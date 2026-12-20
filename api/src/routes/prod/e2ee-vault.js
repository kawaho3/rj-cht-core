'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const SPEC = {
  featureId: 'R39-F18',
  collection: 'e2ee_vault_ledger_f18',
  eventType: 'com.vitatalent.r39.r08_zero_knowledge_e2ee_sensitive_vault_mode.v1',
  requiredFields: ['vaultKeyId', 'ciphertextB64', 'envelopeIv', 'envelopeTag', 'commitmentSha256'],
  transformCreate: (body) => {
    const computedSha256 = crypto
      .createHash('sha256')
      .update(String(body.ciphertextB64))
      .digest('hex');
    const provided = String(body.commitmentSha256).trim().toLowerCase();
    const a = Buffer.from(computedSha256, 'utf8');
    const b = Buffer.from(provided, 'utf8');
    const verified = a.length === b.length && crypto.timingSafeEqual(a, b);
    if (!verified) {
      const err = new Error('Zero-knowledge ciphertext commitment SHA-256 mismatch');
      err.status = 400;
      err.code = 'ZK_COMMITMENT_MISMATCH';
      throw err;
    }
    return {
      vaultKeyId: String(body.vaultKeyId).trim(),
      ciphertextSha256: computedSha256,
      envelopeIv: String(body.envelopeIv).trim(),
      envelopeTag: String(body.envelopeTag).trim(),
      zkVerified: true,
      plaintextStored: false,
      status: 'sealed'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'rotated').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
