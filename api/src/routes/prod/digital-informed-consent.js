'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');
const { encryptField } = require('../../services/prod-runtime');

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F64',
  collection: 'digital_informed_consent_f64',
  eventType: 'com.vitatalent.r39.r33_digital_informed_consent_witness_e_sign.v1',
  requiredFields: [
    'trialId',
    'participantRef',
    'consentTextHash',
    'participantSignature',
    'witnessId',
    'witnessSignature',
    'offlineCapturedAt'
  ],
  transformCreate: (body, ctx) => {
    const trialId = String(body.trialId).trim();
    const participantRef = String(body.participantRef).trim();
    const consentTextHash = String(body.consentTextHash).trim();
    const participantSignature = String(body.participantSignature).trim();
    const witnessId = String(body.witnessId).trim();
    const witnessSignature = String(body.witnessSignature).trim();
    const offlineCapturedAt = String(body.offlineCapturedAt).trim();

    if (witnessId === participantRef) {
      throw httpError(400, 'SELF_WITNESS_FORBIDDEN', 'witnessId must be distinct from participantRef');
    }
    if (!participantSignature || !witnessSignature) {
      throw httpError(400, 'INVALID_SIGNATURES', 'participantSignature and witnessSignature are required');
    }
    const parsedTime = Date.parse(offlineCapturedAt);
    if (!Number.isFinite(parsedTime)) {
      throw httpError(400, 'INVALID_TIMESTAMP', 'offlineCapturedAt must be a valid ISO-8601 timestamp');
    }

    const canonical = `${ctx.tenantId}:${trialId}:${participantRef}:${consentTextHash}:${witnessId}:${offlineCapturedAt}`;
    const r08TimestampSeal = crypto
      .createHmac('sha256', ctx.encryptionKey)
      .update(canonical)
      .digest('hex');

    const encryptedConsentProof = encryptField(
      JSON.stringify({ participantSignature, witnessSignature, consentTextHash, offlineCapturedAt }),
      ctx.encryptionKey
    );

    const consentDigest = crypto
      .createHash('sha256')
      .update(`${canonical}:${r08TimestampSeal}`)
      .digest('hex');

    return {
      trialId,
      participantRef,
      consentTextHash,
      witnessId,
      offlineCapturedAt,
      r08TimestampSeal,
      encryptedConsentProof,
      validConsent: true,
      kpiMet: true,
      consentDigest,
      status: 'signed_synced'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'audited').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
