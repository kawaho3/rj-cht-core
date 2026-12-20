'use strict';

const { createFeatureRouter } = require('./create-feature-router');

const SPEC = {
  featureId: 'R39-F07',
  collection: 'patient_followup_f07',
  eventType: 'com.vitatalent.r39.sms_whatsapp_patient_follow_up_engine.v1',
  requiredFields: ['patientId', 'channel', 'scheduledAt'],
  transformCreate: (body) => {
    if (body.consentVerified !== true) {
      const err = new Error('Explicit patient consentVerified=true is required');
      err.status = 403;
      err.code = 'CONSENT_REQUIRED';
      throw err;
    }
    return {
      patientId: String(body.patientId).trim(),
      channel: body.channel === 'whatsapp' ? 'whatsapp' : 'sms',
      consentVerified: true,
      scheduledAt: String(body.scheduledAt).trim(),
      status: 'scheduled'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'completed').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
