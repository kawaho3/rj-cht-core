const environment = require('@medic/environment');
const PouchDB = require('pouchdb-core');
PouchDB.plugin(require('pouchdb-adapter-http'));
const { DOC_IDS } = require('@medic/constants');
const logger = require('@medic/logger');
const { isDeepStrictEqual } = require('node:util');

const MAX_HISTORY_LIMIT = 10;

const ignore = [
  DOC_IDS.SERVICE_WORKER_META
];

const db = new PouchDB(`${environment.couchUrl}-audit`);

const monitoredPaths = [
  { method: 'POST', path: new RegExp(`/${environment.db}/_bulk_docs/?`), bulk: true },
  { method: 'POST', path: new RegExp(`/${environment.db}/$`) },
  { method: 'PUT', path: new RegExp(`/${environment.db}/(?!.*/)[A-Za-z0-9_]+`) },
];

const isMonitoredUrl = (uri, method) => monitoredPaths.find(
  (monitoredPath) => {
    return method === monitoredPath.method && monitoredPath.path.test(uri);
  }
);
const auditRecord = (body) => {
  if (!body.ok || !body.rev || ignore.includes(body.id)) {
    return;
  }
  return {
    date: new Date(),
    id: body.id,
    rev: body.rev,
  };
};

const getAuditDoc = (auditRecord, rev) => ({
  _id: auditRecord.id,
  _rev: rev,
  history: [],
});

const getAuditHistoryEntry = ({ rev }, requestMetadata) => ({
  rev,
  request_id: requestMetadata?.requestId,
  user: requestMetadata?.user || environment.username,
  date: new Date(),
  service: environment.getService(),
});

const pending = new Map();
const conflicted = result => result?.status === 409 || result?.error === 'conflict';

const save = async docs => {
  const results = await db.bulkDocs(docs);
  if (results?.length !== docs.length || docs.some((doc, index) => {
    const result = results[index];
    return !conflicted(result) && (!result?.ok || !result.rev || result.id !== doc._id);
  })) {
    throw new Error('Unconfirmed audit write');
  }
  return results;
};

// Publish the previous page before replacing the active history. A competing
// writer can already have published it, in which case verify the exact entries.
const rotate = async pages => {
  const results = await save(pages);
  const duplicates = pages.filter((page, index) => conflicted(results[index]));
  if (duplicates.length) {
    const { rows } = await db.allDocs({ keys: duplicates.map(page => page._id), include_docs: true });
    for (const [index, page] of duplicates.entries()) {
      if (!isDeepStrictEqual(rows[index]?.doc?.history, page.history)) {
        throw new Error('Audit history mismatch');
      }
    }
  }
};

// Archive only a full page observed in CouchDB. Publishing entries from an
// uncommitted bulk request would leave a speculative archive if the CAS lost.
const append = async (batches, remaining = 3) => {
  const keys = [...batches.keys()];
  const { rows } = await db.allDocs({ keys, include_docs: true });
  const pages = [];
  const consumed = new Map();
  const current = keys.map((id, index) => {
    const row = rows[index];
    if (!row || (row.error && row.error !== 'not_found') ||
        (row.key && row.key !== id) || (row.doc && row.doc._id !== id)) {
      throw new Error('Unconfirmed audit read');
    }
    const doc = row.doc || getAuditDoc({ id });
    const archived = doc.archiveRecorded || doc.history.some(entry => entry.archived);
    if (archived && batches.get(id)[0].archived) {
      return null;
    }
    const full = doc.history.length >= MAX_HISTORY_LIMIT;
    if (full) {
      // An archive marker has no revision. Keep the most recent document
      // revision as the stable page key even when the marker fills slot ten.
      const last = doc.history.findLast(entry => entry.rev);
      if (!last) {
        throw new Error('Invalid audit page');
      }
      pages.push({ ...doc, _id: doc._id + ':' + last.rev, _rev: undefined });
    }
    const history = full ? [] : [...doc.history];
    const events = batches.get(id).slice(0, MAX_HISTORY_LIMIT - history.length);
    consumed.set(id, events.length);
    const marker = full && archived ? { archiveRecorded: true } : {};
    return { ...doc, ...marker, history: history.concat(events) };
  }).filter(Boolean);
  if (!current.length) {
    return;
  }
  if (pages.length) {
    await rotate(pages);
  }
  const results = await save(current);
  const retry = new Map();
  const next = new Map();
  current.forEach(({ _id: id }, index) => {
    if (conflicted(results[index])) {
      retry.set(id, batches.get(id));
    } else {
      const tail = batches.get(id).slice(consumed.get(id));
      if (tail.length) {
        next.set(id, tail);
      }
    }
  });
  if (retry.size && !remaining) {
    throw new Error('Audit write conflict');
  }
  if (retry.size) {
    await append(retry, remaining - 1);
  }
  if (next.size) {
    await append(next);
  }
};

const write = async (auditQueue, requestMetadata) => {
  // Replication can deliver multiple leaves of the same document in one request.
  // Send a single CAS per id so these leaves do not conflict with one another.
  const batches = new Map();
  for (const item of auditQueue.filter(Boolean)) {
    if (!batches.has(item.id)) {
      batches.set(item.id, []);
    }
    batches.get(item.id).push(getAuditHistoryEntry(item, requestMetadata));
  }
  if (!batches.size) {
    return;
  }
  await enqueue(batches);
};

const enqueue = async batches => {
  // Background callbacks overlap even for sequential HTTP writes. Serialize only
  // intersecting batches in this process. Other replicas still use CouchDB CAS.
  const keys = [...batches.keys()];
  const previous = new Set(keys.map(id => pending.get(id)).filter(Boolean));
  const work = Promise.allSettled([...previous]).then(() => append(batches));
  keys.forEach(id => pending.set(id, work));
  try {
    await work;
  } finally {
    keys.forEach(id => {
      if (pending.get(id) === work) {
        pending.delete(id);
      }
    });
  }
};

const recordAudit = async (body, requestMetadata) => {
  const auditQueue = Array.isArray(body) ? body.map(doc => auditRecord(doc)) : [auditRecord(body)];
  await write(auditQueue, requestMetadata);
};

const prepareBody = (monitoredUrl, requestBody, responseBody) => {
  if (!monitoredUrl.bulk) {
    return responseBody;
  }

  if (typeof requestBody === 'string') {
    requestBody = JSON.parse(requestBody);
  }
  if (requestBody.new_edits === false) {
    // Replication responses may omit successful rows. Never infer success for
    // an explicitly rejected id, or for a specific rejected conflicting leaf.
    const rejected = new Map();
    for (const row of responseBody || []) {
      if (row.error) {
        if (!rejected.has(row.id)) {
          rejected.set(row.id, new Set());
        }
        rejected.get(row.id).add(row.rev || '*');
      }
    }
    return requestBody.docs.map(doc => ({
      id: doc._id,
      rev: doc._rev,
      ok: !rejected.get(doc._id)?.has('*') && !rejected.get(doc._id)?.has(doc._rev)
    }));
  }

  return responseBody;
};

/**
 * An asynchronous callback function that processes an HTTP response and records audit data
 * for monitored URLs. It verifies the response for validity and content type, checks if
 * the URL is monitored, processes the response body, and records the audit as necessary.
 *
 * @param {string} url - The URL of the request being monitored.
 * @param {Object} opts - The options of the HTTP request, including method and body.
 * @param {Response} response - The response object returned from the HTTP request.
 * @param {requestId:string, user:string} requestMetadata - Additional metadata related to the request.
 *
 * @returns {Promise<void>} A promise that resolves when the auditing process is completed.
 */
const fetchCallback = async (url, opts, response, requestMetadata) => {
  if (!response.ok || !response.headers.get('content-type')?.startsWith('application/json')) {
    return;
  }

  const monitoredUrl = isMonitoredUrl(url, opts.method);
  if (!monitoredUrl) {
    return;
  }

  let body;
  if (response.streamed) {
    body = response.body;
  } else {
    const clone = response.clone();
    body = await clone.json();
  }
  body = prepareBody(monitoredUrl, opts.body, body);
  await recordAudit(body, requestMetadata);
};

/**
 * Handles an Express callback to process and record data for monitored URLs.
 *
 * This asynchronous function checks if the requested URL matches predefined monitored URLs and,
 * if applicable, prepares and audits the response data along with additional metadata.
 *
 * @param {Object} req - The HTTP request object from Express. Contains details such as originalUrl and method.
 * @param {*} responseBody - The body of the HTTP response to be processed.
 * @param {requestId:string, user:string} requestMetadata - Metadata associated with the HTTP request
 * @returns {Promise<void>} - A promise that resolves when the audit process has been completed.
 */
const expressCallback = async (req, responseBody, requestMetadata) => {
  const monitoredUrl = isMonitoredUrl(req.originalUrl, req.method);
  if (!monitoredUrl) {
    return;
  }

  const body = prepareBody(monitoredUrl, req.body, responseBody);
  await recordAudit(body, requestMetadata);
};

/**
 * Records the archiving of documents with the given IDs at the specified date.
 *
 * @param {string[]} ids - Array of document IDs to be archived.
 * @param {number} date - The date at which the documents are being archived, in epoch milliseconds.
 * @returns {Promise<void>} - A promise that resolves when the archiving process has been completed.
 */
const recordArchiving = async (ids, date) => {
  const batches = new Map(ids.map(id => [id, [{ date: new Date(date), archived: true }]]));
  try {
    await enqueue(batches);
  } catch (err) {
    if (err.message === 'Audit write conflict') {
      throw new Error('Failed to record archiving audit entries after repeated conflicts', { cause: err });
    }
    throw err;
  }
};

// The proxy may finish the client response before this callback completes.
// Log a redacted failure even for detached callers. Awaiters still get the rejection.
const observed = callback => (...args) => {
  const result = callback(...args);
  result.catch(() => logger.error('Audit write failed. Check audit database health and reconcile missing entries.'));
  return result;
};

module.exports = {
  fetchCallback: observed(fetchCallback),
  expressCallback: observed(expressCallback),
  recordArchiving,
};
