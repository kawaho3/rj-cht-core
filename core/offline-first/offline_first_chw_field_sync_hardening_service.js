const schema = require('./offline_first_chw_field_sync_hardening_schema');

const terminal = status => status === 'completed' || status === 'refresh_required';
const documentId = (actor, id) => `field-sync:${actor.owner}:${id}`;

const checksum = (actor, job, previous, event) => schema.sign(actor.secret, [
  job.type, job.tenant_id, actor.owner, job.id, job.idempotency_key, job.payload_json,
  previous, event.index, event.step, event.status, event.at,
]);

const advance = (actor, job, step, status) => {
  const event = { index: job.events.length + 1, step, status, at: Date.now() };
  event.audit_checksum = checksum(actor, job, job.audit_checksum, event);
  return {
    ...job, status, events: [...job.events, event], audit_checksum: event.audit_checksum,
  };
};

const verifyHistory = (actor, job, id) => {
  if (job.type !== schema.TYPE || job.tenant_id !== actor.tenant || job.id !== id ||
      job._id !== documentId(actor, id)) {
    schema.fail(404);
  }
  let previous = null;
  if (!Array.isArray(job.events) || !job.events.length || job.events.length > 4) {
    schema.fail(500);
  }
  for (const event of job.events) {
    if (event.audit_checksum !== checksum(actor, job, previous, event)) {
      schema.fail(500);
    }
    previous = event.audit_checksum;
  }
  if (job.audit_checksum !== previous || job.status !== job.events.at(-1).status) {
    schema.fail(500);
  }
};

const snapshot = job => ({
  version: 1,
  id: job.id,
  status: job.status,
  completed_steps: job.events.length - 1,
  total_steps: job.payload_json.steps.length,
  audit_checksum: job.audit_checksum,
});

const createService = (storage, onFailure) => {
  const running = new Map();

  const get = async (actor, id) => {
    if (!schema.isDigest(id)) {
      schema.fail(404);
    }
    let job;
    try {
      job = await storage.read(documentId(actor, id));
    } catch (err) {
      if (err.status === 404) {
        schema.fail(404);
      }
      throw err;
    }
    verifyHistory(actor, job, id);
    return job;
  };

  const persist = async job => {
    const result = await storage.write(job);
    if (!result?.ok || !result.rev) {
      schema.fail(503);
    }
    return { ...job, _rev: result.rev };
  };

  const execute = async (actor, job) => {
    const { documents, sequence, steps } = job.payload_json;
    // Every stage is read-only apart from the conditional write of the next checkpoint.
    for (const { id } of steps.slice(job.events.length - 1)) {
      let status;
      if (id === 'counts') {
        const count = await storage.count(actor.username);
        status = count === documents ? 'counts_match' : 'counts_changed';
      } else if (id === 'sequence') {
        status = schema.hash(await storage.sequence()) === sequence ? 'sequence_match' : 'sequence_changed';
      } else {
        status = job.events.some(event => event.status.endsWith('_changed')) ? 'refresh_required' : 'completed';
      }
      job = await persist(advance(actor, job, id, status));
    }
  };

  const schedule = (actor, job) => {
    if (terminal(job.status) || running.has(job._id)) {
      return;
    }
    if (running.size >= 64) {
      schema.fail(503);
    }
    // Only one runner per process. Across replicas, the first writer of the current CouchDB revision wins.
    const run = Promise.resolve()
      .then(() => execute(actor, job))
      .catch(err => {
        if (err.status !== 409) {
          onFailure(job.id);
        }
      })
      .finally(() => running.delete(job._id));
    running.set(job._id, run);
  };

  const submit = async (actor, key, body) => {
    const payload = schema.verify(actor, key, body);
    const id = schema.hash([actor.owner, key]);
    const initial = {
      _id: documentId(actor, id), type: schema.TYPE, id, tenant_id: actor.tenant,
      idempotency_key: key, payload_json: payload, events: [], audit_checksum: null,
    };
    let job;
    try {
      job = await persist(advance(actor, initial, 'accepted', 'queued'));
    } catch (err) {
      if (err.status !== 409) {
        throw err;
      }
      // Reposting also resumes interrupted work after a restart, without repeating committed stages.
      job = await get(actor, id);
    }
    schedule(actor, job);
    return snapshot(job);
  };

  return { submit, get };
};

module.exports = { createService, terminal, snapshot };
