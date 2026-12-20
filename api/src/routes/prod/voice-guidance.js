'use strict';

const { encryptField } = require('../../services/prod-runtime');
const { createFeatureRouter } = require('./create-feature-router');

const SPEC = {
  featureId: 'R39-F04',
  collection: 'voice_guidance_f04',
  eventType: 'com.vitatalent.r39.r02_multilingual_voice_health_guidance.v1',
  requiredFields: ['patientId', 'languageCode', 'guidanceScript'],
  transformCreate: (body, ctx) => {
    const enc = encryptField(body.guidanceScript, ctx.encryptionKey);
    return {
      patientId: String(body.patientId).trim(),
      languageCode: String(body.languageCode).trim(),
      scriptCiphertext: enc.ciphertext,
      scriptIv: enc.iv,
      scriptTag: enc.tag,
      status: 'synthesized'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'qa_approved').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
