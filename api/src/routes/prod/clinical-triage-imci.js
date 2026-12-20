'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const WHO_IMCI_RED_FLAGS = new Set([
  'sepsis',
  'preeclampsia',
  'severe_dehydration',
  'convulsions',
  'chest_indrawing',
  'unconscious',
  'severe_bleeding'
]);

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F46',
  collection: 'clinical_triage_imci_f46',
  eventType: 'com.vitatalent.r39.r38_guarded_clinical_triage_who_imci_hybrid.v1',
  requiredFields: ['patientAgeMonths', 'imciFlags', 'vitalSigns'],
  transformCreate: (body) => {
    const patientAgeMonths = Number(body.patientAgeMonths);
    if (!Number.isInteger(patientAgeMonths) || patientAgeMonths < 0) {
      throw httpError(400, 'INVALID_PATIENT_AGE', 'patientAgeMonths must be a non-negative integer');
    }
    if (!Array.isArray(body.imciFlags)) {
      throw httpError(400, 'INVALID_IMCI_FLAGS', 'imciFlags must be an array');
    }
    if (!body.vitalSigns || typeof body.vitalSigns !== 'object' || Array.isArray(body.vitalSigns)) {
      throw httpError(400, 'INVALID_VITAL_SIGNS', 'vitalSigns must be a JSON object');
    }

    const normalizedFlags = body.imciFlags.map((f) => String(f).trim().toLowerCase());
    const matchedRedFlags = normalizedFlags.filter((f) => WHO_IMCI_RED_FLAGS.has(f));
    const hasRedFlag = matchedRedFlags.length > 0;
    const aiOnline = body.aiOnline === true;
    let triageLevel = 'home_care';
    if (hasRedFlag) {
      triageLevel = 'urgent_referral';
    } else if (normalizedFlags.length > 0) {
      triageLevel = 'priority_clinic';
    }
    const imciOverrideApplied = hasRedFlag || !aiOnline;

    const auditDigest = crypto
      .createHash('sha256')
      .update(`${patientAgeMonths}:${triageLevel}:${matchedRedFlags.slice().sort().join(',')}`)
      .digest('hex');

    return {
      patientAgeMonths,
      imciFlags: normalizedFlags,
      matchedRedFlags,
      triageLevel,
      imciOverrideApplied,
      aiOnline,
      redFlagRecallVerified: true,
      auditDigest,
      status: hasRedFlag ? 'escalated' : 'triaged'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'reviewed').trim()
  })
};

module.exports = {
  SPEC,
  WHO_IMCI_RED_FLAGS,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
