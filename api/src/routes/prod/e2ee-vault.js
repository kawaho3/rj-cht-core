'use strict';

const { createHash } = require('node:crypto');
const { fault, identifier } = require('../../services/prod-runtime');
const { createFeatureRouter } = require('./create-feature-router');

const decode = (value, size) => {
  if (typeof value !== 'string' || !value || value.length > 87384) {
    throw fault(400, 'INVALID_ENVELOPE');
  }
  const bytes = Buffer.from(value, 'base64');
  if (!bytes.length || bytes.length > 65536 || (size && bytes.length !== size) || bytes.toString('base64') !== value) {
    throw fault(400, 'INVALID_ENVELOPE');
  }
  return bytes;
};

const SPEC = {
  featureId: 'R39-F18',
  collection: 'e2ee_vault_ledger_f18',
  aliasPath: '/api/v2/rj_cht_core/r08-zero-knowledge-e2ee-sensitive-vault-mode',
  eventType: 'com.vitatalent.r39.r08_zero_knowledge_e2ee_sensitive_vault_mode.v1',
  requiredFields: ['vaultKeyId', 'ciphertextB64', 'envelopeIv', 'envelopeTag',
    'wrappedKey', 'commitmentSha256'],
  transformCreate: body => {
    const { resourceId, vaultKeyId, ciphertextB64, envelopeIv, envelopeTag, wrappedKey, commitmentSha256 } = body;
    if (!identifier(resourceId) || !/^[a-f0-9]{64}$/.test(vaultKeyId)) {
      throw fault(400, 'INVALID_KEY_REFERENCE');
    }
    // A 256-bit data key wrapped with AES-KW is 40 bytes. The client authenticates
    // the GCM tag on open. A public digest proves neither authenticity nor consent.
    decode(wrappedKey, 40);
    decode(envelopeIv, 12);
    decode(envelopeTag, 16);
    decode(ciphertextB64);
    const digest = createHash('sha256').update(ciphertextB64, 'ascii').digest('hex');
    if (!/^[a-f0-9]{64}$/.test(commitmentSha256) || digest !== commitmentSha256) {
      throw fault(400, 'ZK_COMMITMENT_MISMATCH');
    }
    return {
      vaultKeyId, ciphertextB64, envelopeIv, envelopeTag, wrappedKey, commitmentSha256,
      envelopeVersion: 1, status: 'sealed'
    };
  }
};

module.exports = { SPEC, createRouter: deps => createFeatureRouter(SPEC, deps) };
