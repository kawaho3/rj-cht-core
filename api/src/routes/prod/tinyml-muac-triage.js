'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const classifyMuac = (muacMm) => {
  if (muacMm < 115) {
    return 'severe_acute_malnutrition';
  }
  if (muacMm < 125) {
    return 'moderate_acute_malnutrition';
  }
  return 'normal';
};

const SPEC = {
  featureId: 'R39-F76',
  collection: 'tinyml_muac_triage_f76',
  eventType: 'com.vitatalent.r39.on_device_tinyml_muac_wound_visual_triage.v1',
  requiredFields: ['modelId', 'muacMm', 'lightingQualityScore', 'triageAccuracyPct', 'onDeviceOnly'],
  transformCreate: (body, ctx) => {
    if (body.onDeviceOnly !== true || body.cloudImageUploaded === true) {
      throw httpError(
        403,
        'ON_DEVICE_PRIVACY_REQUIRED',
        'Raw images must stay 100% on-device with zero cloud upload'
      );
    }

    const modelId = String(body.modelId).trim();
    const muacMm = Number(body.muacMm);
    const lightingQualityScore = Number(body.lightingQualityScore);
    const triageAccuracyPct = Number(body.triageAccuracyPct);

    if (!Number.isFinite(muacMm) || muacMm <= 0) {
      throw httpError(400, 'INVALID_MUAC', 'muacMm must be a positive number');
    }
    if (!Number.isFinite(lightingQualityScore) || lightingQualityScore < 0 || lightingQualityScore > 1) {
      throw httpError(400, 'INVALID_LIGHTING_SCORE', 'lightingQualityScore must be between 0 and 1');
    }
    if (!Number.isFinite(triageAccuracyPct) || triageAccuracyPct < 0 || triageAccuracyPct > 100) {
      throw httpError(400, 'INVALID_ACCURACY', 'triageAccuracyPct must be between 0 and 100');
    }
    if (lightingQualityScore < 0.6) {
      throw httpError(
        422,
        'RECAPTURE_LIGHTING_LOW',
        'Lighting quality below 0.6; instruct user to align live framing overlay'
      );
    }

    const severity = classifyMuac(muacMm);
    const inferenceDigest = crypto
      .createHash('sha256')
      .update(`${ctx.tenantId}:${modelId}:${muacMm}:${severity}:${lightingQualityScore}`)
      .digest('hex');

    return {
      modelId,
      muacMm,
      lightingQualityScore,
      triageAccuracyPct,
      onDeviceOnly: true,
      cloudImageUploaded: false,
      framingOverlayPassed: true,
      severity,
      kpiMet: triageAccuracyPct > 90,
      inferenceDigest,
      status: severity === 'severe_acute_malnutrition' ? 'urgent_referral' : 'triaged_local'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'clinician_reviewed').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
