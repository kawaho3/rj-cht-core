// Trusted client only. The CHT API never receives MLS exporter material or the attestor key.
const crypto = require('node:crypto');
const { normalize, identity, toDHIS, toFHIR } = require('../../core/fhir/profile');
const {
  EVENT, ENCRYPTION, canonical, compare, check, digest, uuid, mac, keyOf, stateHash, statement, exact, parse,
} = require('../../core/fhir/fhir_r4_dhis2_interoperability_bridge_schema');

const apply = (previous, frame) => {
  check(frame.version === 1 && frame.event === EVENT && frame.status === 'committed' && digest(frame.id) &&
    (frame.kind === 'snapshot' || frame.kind === 'delta') && digest(frame.audit_checksum), 'INVALID_FRAME');
  const delta = frame.kind === 'delta';
  check(frame.from === (delta ? previous?.cursor : 0) && (!delta || previous?.id === frame.id) &&
    Number.isSafeInteger(frame.cursor) && frame.cursor >= frame.from, 'SYNC_GAP');
  const cells = new Map((delta ? previous.entries : []).map(cell => [cell.tag, cell]));
  for (const cell of frame.entries) {
    cells.set(cell.tag, cell);
  }
  const entries = [...cells.values()].sort(compare);
  check(stateHash(frame.id, frame.clock, entries) === frame.state_checksum, 'STATE_INTEGRITY');
  return { ...frame, from: 0, kind: 'snapshot', entries };
};

const createCodec = ({ tenant, name, exporter, signer }) => {
  check(Buffer.isBuffer(exporter) && exporter.length === 32 && tenant && name, 'MISSING_CLIENT_KEYS');
  const domain = [EVENT, tenant, name];
  const indexKey = Buffer.from(mac(exporter, [...domain, 'index']), 'hex');
  const valueKey = Buffer.from(mac(exporter, [...domain, 'values']), 'hex');
  const streamId = (dataSet, period) => mac(indexKey, [dataSet, period]);
  const aad = (id, tag, replica, tick, time) => Buffer.from(canonical([...domain, id, tag, replica, tick, time]));

  const prepare = (input, replica, previous, remove = false) => {
    const report = input.resourceType === 'Bundle' ? toDHIS(input) : normalize(input);
    const { dataSet, period, dataValues } = report;
    const id = streamId(dataSet, period);
    check(uuid(replica) && dataValues.length && (!previous || previous.id === id), 'INVALID_STREAM');
    const tick = (previous?.clock[replica] || 0) + 1;
    const clock = Object.fromEntries(new Map(Object.entries(previous?.clock || {})).set(replica, tick));
    const time = Object.values(clock).reduce((a, b) => a + b, 0);
    const changes = dataValues.map(row => {
      const tag = mac(indexKey, [id, identity(row)]);
      if (remove) {
        return { tag, box: null };
      }
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', valueKey, iv);
      cipher.setAAD(aad(id, tag, replica, tick, time));
      const body = cipher.update(canonical({ dataSet, period, row }));
      const box = Buffer.concat([iv, body, cipher.final(), cipher.getAuthTag()]).toString('base64url');
      return { tag, box };
    }).sort(compare);
    const delta = { version: 1, encryption: ENCRYPTION, id, replica, clock, changes };
    const key = keyOf(delta);
    const signature = crypto.sign(null, statement(tenant, name, key, delta), signer).toString('base64url');
    return { key, body: { ...delta, signature } };
  };

  const decode = (state, dataSet, period, format) => {
    check(state.id === streamId(dataSet, period) && ['dhis2', 'fhir'].includes(format), 'INVALID_STREAM');
    const dataValues = state.entries.filter(cell => cell.box !== null).map(({ tag, box, replica, tick, time }) => {
      const bytes = Buffer.from(box, 'base64url');
      const decipher = crypto.createDecipheriv('aes-256-gcm', valueKey, bytes.subarray(0, 12));
      decipher.setAuthTag(bytes.subarray(-16));
      decipher.setAAD(aad(state.id, tag, replica, tick, time));
      const data = Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]);
      const item = JSON.parse(data.toString('utf8'));
      check(item.period === period && item.dataSet === dataSet &&
        mac(indexKey, [state.id, identity(item.row)]) === tag, 'INVALID_CELL');
      return item.row;
    });
    const report = { dataSet, period, dataValues };
    return format === 'fhir' ? toFHIR(report) : normalize(report);
  };

  // An outbox file can be replaced after preparation. Check the signature against this client's
  // identity and only send the validated protocol fields, never arbitrary JSON from disk.
  const verifyPacket = input => {
    check(exact(input, ['key', 'body']), 'INVALID_PACKET');
    const verifier = crypto.createPublicKey(signer);
    const delta = parse({ tenant, verifier }, { name }, input.key, input.body);
    return { key: keyOf(delta), body: { ...delta, signature: input.body.signature } };
  };

  return { prepare, decode, streamId, verifyPacket };
};

module.exports = { apply, createCodec };
