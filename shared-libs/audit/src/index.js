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

const append = async (entries, remaining) => {
  const keys = entries.map(item => item.id);
  const { rows } = await db.allDocs({ keys, include_docs: true });
  const pages = [];
  const current = entries.map((entry, index) => {
    const doc = rows[index].doc || getAuditDoc(entry);
    const full = doc.history.length >= MAX_HISTORY_LIMIT;
    if (full) {
      pages.push({ ...doc, _id: doc._id + ':' + doc.history.at(-1).rev, _rev: undefined });
    }
    return { ...doc, history: full ? [entry.event] : [...doc.history, entry.event] };
  });
  if (pages.length) {
    await rotate(pages);
  }
  const results = await save(current);
  const retry = entries.filter((entry, index) => conflicted(results[index]));
  if (retry.length) {
    if (!remaining) {
      throw new Error('Audit write conflict');
    }
    await append(retry, remaining - 1);
  }
};

const write = async (auditQueue, requestMetadata) => {
  const entries = auditQueue.filter(Boolean).map(item => ({
    id: item.id, event: getAuditHistoryEntry(item, requestMetadata),
  }));
  if (!entries.length) {
    return;
  }
  // Background callbacks overlap even for sequential HTTP writes. Serialize only
  // intersecting batches in this process. Other replicas still use CouchDB CAS.
  const previous = new Set(entries.map(item => pending.get(item.id)).filter(Boolean));
  const work = Promise.allSettled([...previous]).then(() => append(entries, 3));
  entries.forEach(item => pending.set(item.id, work));
  try {
    await work;
  } finally {
    entries.forEach(item => {
      if (pending.get(item.id) === work) {
        pending.delete(item.id);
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
    return requestBody.docs.map(doc => ({
      id: doc._id,
      rev: doc._rev,
      ok: true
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
  const existingAuditDocs = await db.allDocs({ keys: ids, include_docs: true });

  const newAuditDocs = [];
  ids.forEach((id, idx) => {
    const auditDoc = existingAuditDocs.rows[idx].doc || getAuditDoc({ id });

    if (auditDoc.history.some(entry => entry.archived)) {
      return;
    }

    auditDoc.history.push({ date: new Date(date), archived: true });
    newAuditDocs.push(auditDoc);
  });
  if (!newAuditDocs.length) {
    return;
  }
  const results = await db.bulkDocs(newAuditDocs);
  const errors = results.filter(result => result.error);
  if (errors.length) {
    throw new Error(`Failed to record archiving audit entries: ${JSON.stringify(errors)}`);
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
