'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_DOC_TYPES = new Set(['vaccine_card', 'prescription', 'discharge_summary', 'national_id']);

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F51',
  collection: 'paper_card_ocr_f51',
  eventType: 'com.vitatalent.r39.r34_paper_health_card_rx_id_ocr_intake.v1',
  requiredFields: ['documentType', 'blurScore', 'extractionAccuracyPct', 'extractedFields'],
  transformCreate: (body) => {
    const documentType = String(body.documentType).trim().toLowerCase();
    const blurScore = Number(body.blurScore);
    const extractionAccuracyPct = Number(body.extractionAccuracyPct);

    if (!ALLOWED_DOC_TYPES.has(documentType)) {
      throw httpError(400, 'INVALID_DOCUMENT_TYPE', `Unsupported documentType: ${documentType}`);
    }
    if (!Number.isFinite(blurScore) || blurScore < 0 || blurScore > 1) {
      throw httpError(400, 'INVALID_BLUR_SCORE', 'blurScore must be between 0 and 1');
    }
    if (blurScore < 0.6) {
      throw httpError(422, 'BLURRY_IMAGE_REJECTED', 'Image sharpness below on-device blur threshold');
    }
    if (!Number.isFinite(extractionAccuracyPct) || extractionAccuracyPct < 0 || extractionAccuracyPct > 100) {
      throw httpError(400, 'INVALID_ACCURACY_PCT', 'extractionAccuracyPct must be between 0 and 100');
    }
    if (
      !body.extractedFields ||
      typeof body.extractedFields !== 'object' ||
      Array.isArray(body.extractedFields) ||
      Object.keys(body.extractedFields).length < 1
    ) {
      throw httpError(400, 'INVALID_EXTRACTED_FIELDS', 'extractedFields must be a non-empty JSON object');
    }
    if (body.ephemeralImageWiped === false) {
      throw httpError(403, 'EPHEMERAL_WIPE_REQUIRED', 'Source image must be wiped ephemerally after OCR');
    }

    const ocrDigest = crypto
      .createHash('sha256')
      .update(`${documentType}:${JSON.stringify(body.extractedFields)}`)
      .digest('hex');

    return {
      documentType,
      blurScore,
      extractionAccuracyPct,
      ephemeralImageWiped: true,
      kpiMet: extractionAccuracyPct > 95,
      extractedFieldCount: Object.keys(body.extractedFields).length,
      extractedFields: body.extractedFields,
      ocrDigest,
      status: 'extracted'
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
