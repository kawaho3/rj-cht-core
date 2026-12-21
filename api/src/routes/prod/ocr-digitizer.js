'use strict';

const { encryptField } = require('../../services/prod-runtime');
const { createFeatureRouter } = require('./create-feature-router');

const SPEC = {
  featureId: 'R39-F06',
  collection: 'ocr_digitizer_f06',
  eventType: 'com.vitatalent.r39.r34_ocr_lab_prescription_digitizer.v1',
  requiredFields: ['documentType', 'extractedText'],
  transformCreate: (body, ctx) => {
    const enc = encryptField(body.extractedText, ctx.encryptionKey);
    return {
      documentType: String(body.documentType).trim(),
      extractedCiphertext: enc.ciphertext,
      extractedIv: enc.iv,
      extractedTag: enc.tag,
      imageWiped: true,
      status: 'digitized'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'verified').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
