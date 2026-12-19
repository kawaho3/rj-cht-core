const crypto = require('node:crypto');

const EVENT = 'com.vitatalent.r39.dedicated_hipaa_phi_isolated_vpc_zone.v1';
const TYPE = 'rj_cht_core_core_f02_state_f02';
const BLOCK = 64 * 1024;
const MAX_BYTES = 16 * 1024 * 1024;
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const sign = (config, fields) => crypto.createHmac('sha256', config.secret)
  .update(JSON.stringify([EVENT, config.tenant, ...fields]))
  .digest('hex');

const fail = (status, reason) => {
  throw Object.assign(new Error(reason), { zoneStatus: status, reason });
};

// Signed by the tenant's trusted R08 client-side encryption boundary. No signing key on this service.
const statement = (tenant, user, key, payload) => Buffer.from(JSON.stringify([
  EVENT, tenant, user, key, payload.version, payload.encryption, payload.form_id, payload.form_rev,
  payload.bytes, payload.sha256,
]));

const validateManifest = (key, body) => {
  const keys = ['version', 'encryption', 'form_id', 'form_rev', 'bytes', 'sha256', 'attestation'];
  if (typeof key !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(key) ||
      !body || typeof body !== 'object' || Object.keys(body).length !== keys.length ||
      !keys.every(field => Object.hasOwn(body, field)) || body.version !== 1 || body.encryption !== 'R08_OPENMLS_1' ||
      typeof body.form_id !== 'string' || !/^[a-zA-Z0-9_][a-zA-Z0-9_.:-]{0,127}$/.test(body.form_id) ||
      typeof body.form_rev !== 'string' || !/^[1-9][0-9]{0,9}-[a-f0-9]{32}$/.test(body.form_rev) ||
      !Number.isSafeInteger(body.bytes) || body.bytes < 64 || body.bytes > MAX_BYTES || !digest(body.sha256) ||
      typeof body.attestation !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(body.attestation)) {
    fail(400, 'INVALID_MANIFEST');
  }
  return Object.fromEntries(keys.map(field => [field, body[field]]));
};

const parse = (config, user, key, body) => {
  const fields = validateManifest(key, body);
  const proof = Buffer.from(fields.attestation, 'base64url');
  if (proof.toString('base64url') !== fields.attestation ||
      !crypto.verify(null, statement(config.tenant, user, key, fields), config.verifier, proof)) {
    fail(403, 'R08_PROOF_REQUIRED');
  }
  return fields;
};

// RFC 9420 MLS 1.0 PrivateMessage. Check the wire envelope in place, without decoding
// or decrypting application data. The complete envelope header must fit in block one.
const checkEnvelope = (block, total) => {
  const invalid = () => fail(422, 'INVALID_MLS_ENVELOPE');
  if (block.length < 4 || block.readUInt32BE(0) !== 0x00010002) {
    invalid();
  }
  let offset = 4;
  const size = () => {
    const width = 2 ** Math.floor(block[offset] / 64);
    if (offset >= block.length || width > 4 || offset + width > block.length) {
      invalid();
    }
    const length = block.readUIntBE(offset, width) % (2 ** (width * 8 - 2));
    if ((width === 2 && length < 64) || (width === 4 && length < 16384)) {
      invalid();
    }
    offset += width;
    return length;
  };
  const group = size();
  offset += group + 8; // group_id and epoch
  if (!group || block[offset++] !== 1) { // application
    invalid();
  }
  const authenticated = size();
  offset += authenticated;
  const sender = size();
  offset += sender;
  const ciphertext = size();
  if (sender < 16 || ciphertext < 16 || offset + ciphertext !== total) {
    invalid();
  }
};

module.exports = {
  EVENT, TYPE, BLOCK, MAX_BYTES, digest, sign, fail, statement, validateManifest, parse, checkEnvelope,
};
