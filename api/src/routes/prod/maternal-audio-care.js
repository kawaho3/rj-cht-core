'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_CHANNELS = new Set(['whatsapp', 'ivr']);
const ALLOWED_STAGES = new Set(['anc', 'pnc', 'immunization', 'nutrition']);

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F48',
  collection: 'maternal_audio_care_f48',
  eventType: 'com.vitatalent.r39.r02_646_language_maternal_child_audio_care.v1',
  requiredFields: ['languageCode', 'channel', 'careStage', 'adherenceLiftPct'],
  transformCreate: (body) => {
    const languageCode = String(body.languageCode).trim().toLowerCase();
    const channel = String(body.channel).trim().toLowerCase();
    const careStage = String(body.careStage).trim().toLowerCase();
    const adherenceLiftPct = Number(body.adherenceLiftPct);

    if (!ALLOWED_CHANNELS.has(channel)) {
      throw httpError(400, 'INVALID_AUDIO_CHANNEL', `Unsupported audio channel: ${channel}`);
    }
    if (!ALLOWED_STAGES.has(careStage)) {
      throw httpError(400, 'INVALID_CARE_STAGE', `Unsupported care stage: ${careStage}`);
    }
    if (!Number.isFinite(adherenceLiftPct) || adherenceLiftPct < 0 || adherenceLiftPct > 100) {
      throw httpError(400, 'INVALID_ADHERENCE_PCT', 'adherenceLiftPct must be between 0 and 100');
    }
    if (body.optInConsent !== true) {
      throw httpError(
        403,
        'PATIENT_OPT_IN_REQUIRED',
        'Explicit patient opt-in consent is required for maternal/child audio care'
      );
    }

    const audioScriptDigest = crypto
      .createHash('sha256')
      .update(`${languageCode}:${channel}:${careStage}:${String(body.scriptTemplate || 'default')}`)
      .digest('hex');

    return {
      languageCode,
      channel,
      careStage,
      optInConsent: true,
      adherenceLiftPct,
      chwQaReviewed: body.chwQaReviewed === true,
      kpiMet: adherenceLiftPct >= 35,
      audioScriptDigest,
      status: 'scheduled'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'delivered').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
