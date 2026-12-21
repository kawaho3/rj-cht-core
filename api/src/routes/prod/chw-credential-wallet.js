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
  featureId: 'R39-F63',
  collection: 'chw_credentials_f63',
  eventType: 'com.vitatalent.r39.r19_chw_credentialing_training_wallet_sync.v1',
  requiredFields: ['chwId', 'badgeType', 'openbadgeIssuer', 'expiresAt'],
  transformCreate: (body) => {
    const chwId = String(body.chwId).trim();
    const badgeType = String(body.badgeType).trim();
    const openbadgeIssuer = String(body.openbadgeIssuer).trim();
    const expiresAt = String(body.expiresAt).trim();

    if (!openbadgeIssuer.startsWith('https://')) {
      throw httpError(400, 'INVALID_ISSUER_URL', 'openbadgeIssuer must use HTTPS');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expiresAt)) {
      throw httpError(400, 'INVALID_EXPIRY_DATE', 'expiresAt must be YYYY-MM-DD');
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    const expired = expiresAt < todayIso;
    const credentialDigest = crypto
      .createHash('sha256')
      .update(`${chwId}:${badgeType}:${openbadgeIssuer}:${expiresAt}`)
      .digest('hex');

    return {
      chwId,
      badgeType,
      openbadgeIssuer,
      openbadgeFormat: 'JSON-LD',
      expiresAt,
      expired,
      restrictedFormsBlocked: expired,
      kpiMet: true,
      credentialDigest,
      status: expired ? 'expired_blocked' : 'active'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'renewed').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
