'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F45',
  collection: 'voice_xform_intake_f45',
  eventType: 'com.vitatalent.r39.r10_offline_voice_to_xform_dialect_intake.v1',
  requiredFields: ['xformId', 'dialectCode', 'fillLatencyMs', 'vadConfidence', 'mappedFields'],
  transformCreate: (body) => {
    const xformId = String(body.xformId).trim();
    const dialectCode = String(body.dialectCode).trim().toLowerCase();
    const fillLatencyMs = Number(body.fillLatencyMs);
    const vadConfidence = Number(body.vadConfidence);

    if (!Number.isFinite(fillLatencyMs) || fillLatencyMs <= 0) {
      throw httpError(400, 'INVALID_FILL_LATENCY', 'fillLatencyMs must be a positive number');
    }
    if (!Number.isFinite(vadConfidence) || vadConfidence < 0 || vadConfidence > 1) {
      throw httpError(400, 'INVALID_VAD_CONFIDENCE', 'vadConfidence must be between 0 and 1');
    }
    if (!body.mappedFields || typeof body.mappedFields !== 'object' || Array.isArray(body.mappedFields)) {
      throw httpError(400, 'INVALID_MAPPED_FIELDS', 'mappedFields must be a JSON object');
    }
    if (Object.keys(body.mappedFields).length < 1) {
      throw httpError(400, 'EMPTY_MAPPED_FIELDS', 'mappedFields must contain at least one XForm field');
    }
    if (body.onDeviceAudioOnly === false) {
      throw httpError(
        403,
        'ON_DEVICE_AUDIO_REQUIRED',
        'Offline voice-to-XForm intake requires 100% on-device audio processing'
      );
    }

    const confirmUiRequired = vadConfidence < 0.85;
    const transcriptBindingDigest = crypto
      .createHash('sha256')
      .update(`${xformId}:${dialectCode}:${JSON.stringify(body.mappedFields)}`)
      .digest('hex');

    return {
      xformId,
      dialectCode,
      fillLatencyMs,
      vadConfidence,
      onDeviceAudioOnly: true,
      confirmUiRequired,
      kpiMet: fillLatencyMs < 1200,
      mappedFieldCount: Object.keys(body.mappedFields).length,
      mappedFields: body.mappedFields,
      transcriptBindingDigest,
      status: confirmUiRequired ? 'awaiting_chw_confirm' : 'bound'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'confirmed').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
