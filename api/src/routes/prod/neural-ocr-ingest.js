'use strict';

const crypto = require('crypto');
const { encryptField } = require('../../services/prod-runtime');
const { createFeatureRouter } = require('./create-feature-router');

const routeOcrEngine = (confidence) => {
  if (confidence >= 0.9) {
    return 'tesseract_fast_cpu';
  }
  if (confidence >= 0.75) {
    return 'surya_paddle_ocr';
  }
  return 'minicpm_v_neural';
};

const SPEC = {
  featureId: 'R39-F30',
  collection: 'ocr_extraction_jobs_f30',
  eventType: 'com.vitatalent.r39.r34_neural_ocr_r43_attachment_ingestion.v1',
  requiredFields: ['attachmentB64', 'confidenceScore', 'extractedMarkdown'],
  transformCreate: (body, ctx) => {
    const confidenceScore = Number(body.confidenceScore);
    if (!Number.isFinite(confidenceScore) || confidenceScore < 0 || confidenceScore > 1) {
      const err = new Error('confidenceScore must be between 0 and 1');
      err.status = 400;
      err.code = 'INVALID_CONFIDENCE';
      throw err;
    }
    const attachmentSha256 = crypto
      .createHash('sha256')
      .update(String(body.attachmentB64))
      .digest('hex');
    const enc = encryptField(String(body.extractedMarkdown), ctx.encryptionKey);
    return {
      selectedEngine: routeOcrEngine(confidenceScore),
      confidenceScore,
      attachmentSha256,
      markdownCiphertext: enc.ciphertext,
      markdownIv: enc.iv,
      markdownTag: enc.tag,
      status: 'extracted'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'verified').trim()
  })
};

module.exports = {
  SPEC,
  routeOcrEngine,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
