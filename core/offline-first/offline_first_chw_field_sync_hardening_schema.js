const { createHash, createHmac, timingSafeEqual } = require('node:crypto');

const EVENT = 'com.vitatalent.r39.offline_first_chw_field_sync_hardening.v1';
const TYPE = 'rj_cht_core_core_f01_state_f01';
const isDigest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const sign = (secret, data) => createHmac('sha256', secret).update(JSON.stringify(data)).digest('hex');
const fail = status => {
  throw Object.assign(new Error('Field sync request rejected'), { syncStatus: status });
};

const shape = (object, keys) => object && !Array.isArray(object) && typeof object === 'object' &&
  Object.keys(object).length === keys.length && keys.every(key => Object.hasOwn(object, key));

const steps = [
  { id: 'counts', after: [] },
  { id: 'sequence', after: [] },
  { id: 'checkpoint', after: ['counts', 'sequence'] },
];

// v1 has a closed vocabulary and bounded graph. Never accept arbitrary work or clinical content.
const compile = input => {
  if (!Array.isArray(input) || input.length !== steps.length) {
    fail(400);
  }
  const pending = new Map();
  for (const step of input) {
    if (!shape(step, ['id', 'after']) || !steps.some(item => item.id === step.id) || pending.has(step.id) ||
        !Array.isArray(step.after) || step.after.length > 2 || new Set(step.after).size !== step.after.length ||
        !step.after.every(id => steps.some(item => item.id === id))) {
      fail(400);
    }
    pending.set(step.id, [...step.after].sort());
  }
  const plan = [];
  while (pending.size) {
    const next = [...pending.keys()].sort().find(id => pending.get(id).every(dep => !pending.has(dep)));
    if (!next || JSON.stringify(pending.get(next)) !== JSON.stringify(steps.find(item => item.id === next).after)) {
      fail(400);
    }
    plan.push({ id: next, after: pending.get(next) });
    pending.delete(next);
  }
  return plan;
};

const parse = body => {
  if (!shape(body, ['version', 'documents', 'manifest', 'sequence', 'steps']) || body.version !== 1 ||
      !Number.isSafeInteger(body.documents) || body.documents < 0 ||
      !isDigest(body.manifest) || !isDigest(body.sequence)) {
    fail(400);
  }
  return {
    version: 1, documents: body.documents, manifest: body.manifest, sequence: body.sequence,
    steps: compile(body.steps),
  };
};

const configuration = () => {
  const { RJ_FIELD_SYNC_TENANT_ID: tenant, RJ_FIELD_SYNC_SECRET: secret } = process.env;
  if (tenant && /^[a-zA-Z0-9_-]{1,64}$/.test(tenant) && secret && Buffer.byteLength(secret) >= 32) {
    return { tenant, secret };
  }
};

const assigned = user => user?.name && !user.inactive && Array.isArray(user.roles) && user.roles.length &&
  Array.isArray(user.facility_id) && user.facility_id.length &&
  user.facility_id.every(id => typeof id === 'string' && id);

const principal = (config, user) => {
  if (!assigned(user)) {
    fail(403);
  }
  const owner = sign(config.secret, [
    config.tenant, user.name, [...user.roles].sort(), user.contact_id, [...user.facility_id].sort(),
  ]);
  return { ...config, owner, username: user.name };
};

const ticketKey = (actor, payload) => sign(actor.secret, [EVENT, actor.owner, payload]);

const offer = (user, revisions, sequence) => {
  const config = configuration();
  // An unassigned account still gets the original CHT replication response.
  if (!config || !assigned(user) || !Array.isArray(revisions) || sequence === undefined || sequence === null) {
    return;
  }
  const actor = principal(config, user);
  const payload = {
    version: 1, documents: revisions.length, manifest: hash(revisions.map(({ id, rev }) => [id, rev])),
    sequence: hash(sequence), steps: compile(steps),
  };
  return { key: ticketKey(actor, payload), payload };
};

const verify = (actor, key, body) => {
  const payload = parse(body);
  if (!isDigest(key)) {
    fail(400);
  }
  if (!timingSafeEqual(Buffer.from(key), Buffer.from(ticketKey(actor, payload)))) {
    fail(409);
  }
  return payload;
};

module.exports = { EVENT, TYPE, configuration, principal, offer, verify, isDigest, sign, hash, fail };
