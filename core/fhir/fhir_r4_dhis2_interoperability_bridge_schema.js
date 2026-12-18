const crypto = require('node:crypto');

const EVENT = 'com.vitatalent.r39.fhir_r4_dhis2_interoperability_bridge.v1';
const TYPE = 'rj_cht_core_core_f03_state_f03';
const PATH = '/api/v2/rj_cht_core/fhir-r4-dhis2-interoperability-bridge';
const ENCRYPTION = 'R08_MLS_EXPORTER_AES256GCM_V1';
const MAX_VALUES = 256;
const MAX_REPLICAS = 32;
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const uid = value => typeof value === 'string' && /^[A-Za-z][a-zA-Z0-9]{10}$/.test(value);
const month = value => typeof value === 'string' && /^[1-9][0-9]{3}(0[1-9]|1[012])$/.test(value);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const exact = (value, keys, optional = []) => object(value) && keys.every(k => Object.hasOwn(value, k)) &&
  Object.keys(value).every(k => keys.includes(k) || optional.includes(k));
const fail = (status, code) => {
  throw Object.assign(new Error(code), { bridgeStatus: status, code });
};
const check = (ok, code = 'INVALID_DELTA') => {
  if (!ok) {
    fail(400, code);
  }
};

// Only the bounded, validated protocol fields enter this encoding. CouchDB may reorder object keys.
const canonical = value => JSON.stringify(value, (key, node) => object(node) ?
  Object.fromEntries(Object.keys(node).sort().map(name => [name, node[name]])) : node);
const hash = data => crypto.createHash('sha256').update(canonical(data)).digest('hex');
const mac = (secret, data) => crypto.createHmac('sha256', secret).update(canonical(data)).digest('hex');
const compare = (a, b) => Number(a.tag > b.tag) - Number(a.tag < b.tag);
const keyOf = delta => delta.replica + ':' + delta.clock[delta.replica];
const statement = (tenant, name, key, delta) => Buffer.from(canonical([EVENT, tenant, name, key, delta]));
const stateHash = (id, clock, entries) => hash([EVENT, id, clock, entries]);

const filters = input => {
  check(exact(input, ['version', 'period', 'dataSet', 'orgUnit']) && input.version === 1 &&
    uid(input.dataSet) && month(input.period) && uid(input.orgUnit), 'INVALID_FILTERS');
  return { version: 1, period: input.period, dataSet: input.dataSet, orgUnit: input.orgUnit };
};

const parse = (config, actor, key, body) => {
  check(exact(body, ['version', 'id', 'replica', 'clock', 'changes', 'encryption', 'signature']));
  const { signature, ...delta } = body;
  const { version, id, replica, clock, changes, encryption } = delta;
  check(version === 1 && encryption === ENCRYPTION && digest(id) && uuid(replica));
  check(object(clock) && Object.hasOwn(clock, replica) && Object.keys(clock).length <= MAX_REPLICAS);
  for (const [writer, tick] of Object.entries(clock)) {
    check(uuid(writer) && Number.isInteger(tick) && tick > 0 && tick <= 0x7fffffff, 'INVALID_CLOCK');
  }
  check(key === keyOf(delta), 'INVALID_KEY');
  check(Array.isArray(changes) && changes.length && changes.length <= MAX_VALUES);
  let last = '';
  for (const cell of changes) {
    check(exact(cell, ['tag', 'box']) && digest(cell.tag) && cell.tag > last);
    last = cell.tag;
    check(cell.box === null || (typeof cell.box === 'string' && /^[\w-]{80,640}$/.test(cell.box) &&
      Buffer.from(cell.box, 'base64url').toString('base64url') === cell.box), 'INVALID_CIPHERTEXT');
  }
  check(typeof signature === 'string' && /^[\w-]{86}$/.test(signature));
  const proof = Buffer.from(signature, 'base64url');
  if (proof.toString('base64url') !== signature ||
      !crypto.verify(null, statement(config.tenant, actor.name, key, delta), config.verifier, proof)) {
    fail(403, 'INVALID_ATTESTATION');
  }
  return delta;
};

module.exports = {
  EVENT, TYPE, PATH, ENCRYPTION, MAX_VALUES, MAX_REPLICAS, uuid, digest, uid, month, exact, fail, check,
  canonical, hash, mac, compare, keyOf, statement, stateHash, parse, filters,
};
