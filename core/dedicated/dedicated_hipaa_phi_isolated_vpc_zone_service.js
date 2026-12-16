const { createHash } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const schema = require('./dedicated_hipaa_phi_isolated_vpc_zone_schema');
const { deadline, watchArchive, unavailable } = require('./dedicated_hipaa_phi_isolated_vpc_zone_adapter');

const { fail, sign, TYPE, EVENT, BLOCK } = schema;

const snapshot = job => ({
  version: 1, event: EVENT, id: job.id, status: job.status,
  received: job.status === 'committed' ? job.payload_json.bytes : 0,
  sha256: job.payload_json.sha256, audit_checksum: job.audit_checksum,
});

const createService = (config, storage, vault) => {
  const document = (actor, id) => 'phi-zone:' + actor.owner + ':' + id;
  const checksum = (job, previous, event) => sign(config, [
    TYPE, job._id, job.id, job.idempotency_key, job.payload_json, previous, event.status, event.at,
  ]);

  const transition = (job, status) => {
    const event = { status, at: Date.now() };
    event.audit_checksum = checksum(job, job.audit_checksum, event);
    return { ...job, status, audit_checksum: event.audit_checksum, events: [...job.events, event] };
  };

  const load = async (actor, id) => {
    if (!schema.digest(id)) {
      fail(404, 'NOT_FOUND');
    }
    const key = document(actor, id);
    const job = await storage.read(key).catch(err => {
      if (err.status !== 404) {
        throw err;
      }
    });
    if (!job) {
      return;
    }
    if (job._id !== key || job.type !== TYPE || job.id !== id || job.tenant_id !== config.tenant) {
      fail(404, 'NOT_FOUND');
    }
    const expected = job.status === 'committed' ? ['accepted', 'committed'] : ['accepted'];
    if (job.status !== expected.at(-1) || job.events?.length !== expected.length) {
      fail(500, 'AUDIT_INTEGRITY');
    }
    let previous = null;
    for (const [index, event] of job.events.entries()) {
      if (event?.status !== expected[index] || event.audit_checksum !== checksum(job, previous, event)) {
        fail(500, 'AUDIT_INTEGRITY');
      }
      previous = event.audit_checksum;
    }
    if (job.audit_checksum !== previous) {
      fail(500, 'AUDIT_INTEGRITY');
    }
    return job;
  };

  const get = async (actor, id) => {
    const job = await load(actor, id);
    if (!job) {
      fail(404, 'NOT_FOUND');
    }
    return job;
  };

  const save = async (actor, job) => {
    try {
      const result = await storage.write(job);
      if (!result?.ok || !result.rev) {
        throw unavailable();
      }
      return job;
    } catch (err) {
      if (err.status !== 409) {
        throw err;
      }
      return get(actor, job.id);
    }
  };

  const submit = async (actor, key, body) => {
    const payload = schema.parse(config, actor.name, key, body);
    const id = sign(config, ['id', actor.owner, key]);
    let job = await load(actor, id);
    if (!job) {
      await storage.checkForm(payload);
      const initial = {
        _id: document(actor, id), type: TYPE, tenant_id: config.tenant, id,
        idempotency_key: key, payload_json: payload, events: [], audit_checksum: null,
      };
      job = await save(actor, transition(initial, 'accepted'));
    }
    if (JSON.stringify(job.payload_json) !== JSON.stringify(payload)) {
      fail(409, 'IDEMPOTENCY_CONFLICT');
    }
    return snapshot(job);
  };

  // Consume one frame at a time. A slow disk or response consumer pauses inbound gRPC reads.
  const receive = async (job, next, send, write) => {
    const payload = job.payload_json;
    const hash = createHash('sha256');
    let received = 0;
    let previous = job.audit_checksum;
    for (;;) {
      const { done, value: frame } = await next();
      if (done) {
        fail(400, 'MISSING_FINISH');
      }
      if (frame.part === 'finish_sha256') {
        if (received !== payload.bytes || hash.digest('hex') !== payload.sha256 ||
            frame.finish_sha256 !== payload.sha256 || !(await next()).done) {
          fail(422, 'CHECKSUM_MISMATCH');
        }
        return;
      }
      const block = frame.block;
      if (frame.part !== 'block' || !Buffer.isBuffer(block) ||
          block.length !== Math.min(BLOCK, payload.bytes - received) || !block.length) {
        fail(400, 'INVALID_BLOCK');
      }
      if (!received) {
        schema.checkEnvelope(block, payload.bytes);
      }
      hash.update(block);
      await write(block);
      received += block.length;
      previous = sign(config, ['receiving', job.id, previous, received, hash.copy().digest('hex')]);
      await send({ ...snapshot(job), status: 'receiving', received, audit_checksum: previous });
    }
  };

  // Per-process admission control. Halve the window under pressure and recover one slot at a time.
  let active = 0;
  let window = 8;
  const run = async (authorize, frames, send, cancelled, rejectCaller) => {
    if (active >= window) {
      throw unavailable();
    }
    active++;
    let failed = false;
    const start = performance.now();
    const remainingTime = () => {
      const remaining = 30000 - (performance.now() - start);
      if (remaining <= 0 || cancelled()) {
        throw unavailable();
      }
      return remaining;
    };
    const next = () => {
      const remaining = remainingTime();
      return deadline(frames.next(), Math.min(remaining, 5000));
    };
    try {
      const actor = await deadline(authorize());
      const { value: first } = await next();
      if (first?.part !== 'open_id') {
        fail(400, 'INVALID_OPEN');
      }
      const job = await deadline(get(actor, first.open_id));
      if (job.status === 'committed') {
        await watchArchive(() => vault.verify(job), rejectCaller);
        remainingTime();
        return await send(snapshot(job));
      }
      await send(snapshot(job));
      const beforePublish = async () => {
        remainingTime();
        const current = await deadline(authorize());
        if (current.owner !== actor.owner) {
          fail(403, 'ACCESS_CHANGED');
        }
        await deadline(storage.checkForm(job.payload_json));
        remainingTime();
      };
      await watchArchive(pause => vault.stage(
        job,
        write => receive(job, () => pause(next), event => pause(() => send(event)), write),
        () => pause(beforePublish)
      ), rejectCaller);
      remainingTime();
      const result = await deadline(save(actor, transition(job, 'committed')));
      await send(snapshot(result));
    } catch (err) {
      failed = true;
      if (!err.zoneStatus || err.zoneStatus >= 500) {
        window = Math.max(1, Math.floor(window / 2));
      }
      throw err;
    } finally {
      active--;
      const elapsed = performance.now() - start;
      if (elapsed > 650) {
        window = Math.max(1, Math.floor(window / 2));
      } else if (!failed && elapsed < 325 && active === window - 1) {
        window = Math.min(32, window + 1);
      }
    }
  };

  const transfer = (authorize, frames, send, cancelled) => {
    const timeout = Promise.withResolvers();
    const work = run(authorize, frames, send, cancelled, timeout.reject);
    return Promise.race([work, timeout.promise]);
  };

  return { submit, get, transfer };
};

module.exports = { createService, snapshot };
