'use strict';

const { createFeatureRouter } = require('./create-feature-router');

const SPEC = {
  featureId: 'R39-F05',
  collection: 'maternal_pediatric_alerts_f05',
  eventType: 'com.vitatalent.r39.automated_maternal_pediatric_risk_alerts.v1',
  requiredFields: ['patientId', 'systolicBp', 'tempC'],
  transformCreate: (body) => {
    const redFlags = [];
    if (Number(body.systolicBp) >= 160) {
      redFlags.push('SEVERE_PREECLAMPSIA_BP');
    }
    if (Number(body.tempC) >= 39.0) {
      redFlags.push('HIGH_FEVER_SEPSIS_RISK');
    }
    return {
      patientId: String(body.patientId).trim(),
      severity: redFlags.length > 0 ? 'urgent-referral' : 'routine',
      redFlags,
      decisionSupportOnly: true,
      requiresClinicianSignoff: true
    };
  },
  transformUpdate: (body) => ({
    clinicianSignedOff: Boolean(body.clinicianSignedOff),
    status: body.clinicianSignedOff ? 'signed_off' : 'pending_review'
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
