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
  featureId: 'R39-F74',
  collection: 'patient_magic_link_pwa_f74',
  eventType: 'com.vitatalent.r39.patient_companion_sms_magic_link_pwa.v1',
  requiredFields: ['patientRef', 'audioCareLocale', 'pinDobGateEnabled', 'ttlMinutes', 'openRatePct'],
  transformCreate: (body, ctx) => {
    const patientRef = String(body.patientRef).trim();
    const audioCareLocale = String(body.audioCareLocale).trim();
    const ttlMinutes = Number(body.ttlMinutes);
    const openRatePct = Number(body.openRatePct);

    if (body.pinDobGateEnabled !== true) {
      throw httpError(
        403,
        'SHARED_PHONE_GATE_REQUIRED',
        'pinDobGateEnabled must be true to protect shared family phones'
      );
    }
    if (!Number.isFinite(ttlMinutes) || ttlMinutes < 5 || ttlMinutes > 1440) {
      throw httpError(400, 'INVALID_TTL', 'ttlMinutes must be between 5 and 1440');
    }
    if (!Number.isFinite(openRatePct) || openRatePct < 0 || openRatePct > 100) {
      throw httpError(400, 'INVALID_OPEN_RATE', 'openRatePct must be between 0 and 100');
    }

    const nonce = crypto.randomBytes(16).toString('hex');
    const magicTokenHash = crypto
      .createHmac('sha256', ctx.encryptionKey)
      .update(`${ctx.tenantId}:${patientRef}:${nonce}`)
      .digest('hex');
    const expiresAt = new Date(Date.now() + ttlMinutes * 60000).toISOString();

    return {
      patientRef,
      magicTokenHash,
      pinDobGateEnabled: true,
      audioCareLocale,
      expiresAt,
      openRatePct,
      kpiMet: openRatePct >= 60,
      status: 'link_issued'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'patient_confirmed').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
