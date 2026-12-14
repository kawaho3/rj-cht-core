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
  if (version !== 1 || !digest(ticket.key) || documents !== revisions.length ||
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

const verifyWrites = results => {
  if (!Array.isArray(results) || results.some(row => row.error)) {
    throw new Error('Incomplete field sync write');
  }
};

const confirm = async (ticket, signal) => {
  const options = { credentials: 'same-origin', redirect: 'error', signal };
  const response = await fetch(ENDPOINT, {
    ...options,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': ticket.key },
    body: JSON.stringify(ticket.payload),
  });
  if (!response.ok) {
    return;
  }
  let receipt = await response.json();
  const id = receipt.id;
  if (response.status === 202 && digest(id)) {
    const progress = await fetch(`${ENDPOINT}/${id}`, options);
    if (!progress.ok) {
      return;
    }
    receipt = await progress.json();
  }
  const { version, status, audit_checksum } = receipt;
  if (version === 1 && digest(id) && receipt.id === id && digest(audit_checksum) &&
      ['completed', 'refresh_required'].includes(status)) {
    return { id, status, audit_checksum };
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
  if (previous && previous.key === ticket.key && previous.status === 'completed') {
    return;
  }

  // Only retry on a fresh authorized pull with the same key. Newer manifests supersede old pending work.
  const pending = { _id: LOCAL_ID, _rev: previous && previous._rev, key: ticket.key, status: 'pending' };
  let saved;
  try {
    saved = await db.put(pending);
  } catch (err) {
    if (err.status === 409) {
      return;
    }
    throw err;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 350);
  try {
    const receipt = await confirm(ticket, controller.signal);
    if (receipt) {
      await db.put({ ...pending, _rev: saved.rev, ...receipt });
    }
  } catch (err) {
    // A concurrent tab may also have advanced the checkpoint.
    if (err.status !== 409) {
      console.warn('Field sync confirmation deferred until the next verified pull');
    }
  } finally {
    clearTimeout(timer);
  }
};

module.exports = { verifyManifest, verifyBatch, verifyWrites, checkpoint };
