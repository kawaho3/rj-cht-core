const ENDPOINT = '/api/v2/rj_cht_core/offline-first-chw-field-sync-hardening';
const LOCAL_ID = '_local/rj-field-sync-v1';
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

const hash = async value => {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const result = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(result), byte => byte.toString(16).padStart(2, '0')).join('');
};

// Only carry these metadata fields over to the checkpoint endpoint, even after a server upgrade.
const verifyManifest = async ({ field_sync: ticket, doc_ids_revs: revisions, last_seq: sequence }) => {
  if (ticket === undefined) {
    return;
  }
  const { version, documents, manifest, sequence: sequenceHash } = (ticket && ticket.payload) || {};
  if (version !== 1 || !digest(ticket.key) || !Array.isArray(revisions) || documents !== revisions.length ||
      sequence === undefined || sequence === null ||
      revisions.some(row => !row || typeof row.id !== 'string' || !row.id || typeof row.rev !== 'string' || !row.rev) ||
      new Set(revisions.map(row => row.id)).size !== revisions.length ||
      manifest !== await hash(revisions.map(({ id, rev }) => [id, rev])) || sequenceHash !== await hash(sequence)) {
    throw new Error('Invalid field sync manifest');
  }
  const steps = [
    { id: 'counts', after: [] },
    { id: 'sequence', after: [] },
    { id: 'checkpoint', after: ['counts', 'sequence'] },
  ];
  return { key: ticket.key, payload: { version, documents, manifest, sequence: sequenceHash, steps } };
};

const verifyBatch = (batch, docs) => {
  const expected = new Map(batch.map(({ id, rev }) => [id, rev]));
  if (docs.length !== batch.length ||
      docs.some(doc => expected.get(doc._id) !== doc._rev || !expected.delete(doc._id))) {
    throw new Error('Incomplete field sync download');
  }
};

const verifyDeleteList = (batch, ids) => {
  const requested = new Set(batch);
  if (!Array.isArray(ids) || ids.some(id => !requested.delete(id))) {
    throw new Error('Invalid field sync deletion list');
  }
};

// PouchDB returns only errors for new_edits:false. Ordinary deletions must acknowledge each requested ID.
const verifyWrites = (results, deletedIds) => {
  if (!Array.isArray(results) || results.some(row => !row || row.error || row.ok === false) ||
      (deletedIds && (results.length !== deletedIds.length ||
        results.some((row, i) => row.ok !== true || row.id !== deletedIds[i])))) {
    throw new Error('Incomplete field sync write');
  }
};

const statuses = [
  ['queued'], ['counts_match', 'counts_changed'], ['sequence_match', 'sequence_changed'],
  ['completed', 'refresh_required'],
];

const validReceipt = receipt => receipt && receipt.version === 1 &&
  digest(receipt.id) && digest(receipt.audit_checksum) &&
  receipt.total_steps === 3 && Number.isInteger(receipt.completed_steps) &&
  receipt.completed_steps >= 0 && receipt.completed_steps < statuses.length &&
  statuses[receipt.completed_steps].includes(receipt.status);

const confirm = async (ticket, signal) => {
  const options = { credentials: 'same-origin', redirect: 'error', signal };
  const response = await fetch(ENDPOINT, {
    ...options,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': ticket.key },
    body: JSON.stringify(ticket.payload),
  });
  if (response.status !== 200 && response.status !== 202) {
    return;
  }
  let receipt = await response.json();
  if (!validReceipt(receipt)) {
    return;
  }
  const { id } = receipt;
  // One POST can start three asynchronous stages. Poll the same job within the original deadline.
  if (response.status === 202) {
    for (const wait of [0, 25, 50]) {
      if (wait) {
        await new Promise(resolve => setTimeout(resolve, wait));
      }
      if (signal.aborted) {
        return;
      }
      const progress = await fetch(`${ENDPOINT}/${id}`, options);
      if (progress.status !== 200) {
        return;
      }
      const next = await progress.json();
      if (!validReceipt(next) || next.id !== id || next.completed_steps < receipt.completed_steps) {
        return;
      }
      receipt = next;
      if (receipt.completed_steps === 3) {
        break;
      }
    }
  }
  if (receipt.completed_steps === 3) {
    return { id, status: receipt.status, audit_checksum: receipt.audit_checksum };
  }
};

const getReceipt = async ticket => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 350);
  try {
    return await confirm(ticket, controller.signal).catch(() => {
      console.warn('Field sync confirmation deferred until the next verified pull');
    });
  } finally {
    clearTimeout(timer);
  }
};

const save = async (db, doc) => {
  try {
    const result = await db.put(doc);
    if (!result || typeof result.rev !== 'string' || !result.rev || result.ok === false) {
      throw new Error('Incomplete field sync checkpoint write');
    }
    return result.rev;
  } catch (err) {
    // A concurrent tab may already have advanced the checkpoint.
    if (err.status === 409) {
      return;
    }
    throw err;
  }
};

const checkpoint = async (db, ticket, revisions) => {
  if (!ticket) {
    return;
  }
  // Read back the exact revisions, including conflict leaves. A successful HTTP response alone is insufficient.
  for (let i = 0; i < revisions.length; i += 100) {
    const wanted = Object.fromEntries(revisions.slice(i, i + 100).map(({ id, rev }) => [id, [rev]]));
    if (Object.keys(await db.revsDiff(wanted)).length) {
      throw new Error('Missing local field sync revision');
    }
  }

  let previous;
  try {
    previous = await db.get(LOCAL_ID);
  } catch (err) {
    if (err.status !== 404) {
      throw err;
    }
  }
  if (previous && previous.key === ticket.key && previous.status === 'completed' &&
      digest(previous.id) && digest(previous.audit_checksum)) {
    return;
  }

  // Only retry on a fresh authorized pull with the same key. Newer manifests supersede old pending work.
  const pending = { _id: LOCAL_ID, _rev: previous && previous._rev, key: ticket.key, status: 'pending' };
  const rev = await save(db, pending);
  const receipt = rev && await getReceipt(ticket);
  if (receipt) {
    await save(db, { ...pending, _rev: rev, ...receipt });
  }
};

module.exports = { verifyManifest, verifyBatch, verifyDeleteList, verifyWrites, checkpoint };
