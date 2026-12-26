'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_SCOPES = new Set(['patient', 'household', 'clinic', 'district']);

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F52',
  collection: 'clinical_rebac_f52',
  eventType: 'com.vitatalent.r39.r22_clinical_rebac_catchment_break_glass_acl.v1',
  requiredFields: ['catchmentId', 'resourceScope', 'authCheckMs', 'jwtTtlSeconds'],
  transformCreate: (body, ctx) => {
    const catchmentId = String(body.catchmentId).trim();
    const resourceScope = String(body.resourceScope).trim().toLowerCase();
    const authCheckMs = Number(body.authCheckMs);
    const jwtTtlSeconds = Number(body.jwtTtlSeconds);
    const breakGlass = body.breakGlass === true;
    const breakGlassReason = body.breakGlassReason ? String(body.breakGlassReason).trim() : '';

    if (!ALLOWED_SCOPES.has(resourceScope)) {
      throw httpError(400, 'INVALID_RESOURCE_SCOPE', `Unsupported resourceScope: ${resourceScope}`);
    }
    if (!Number.isFinite(authCheckMs) || authCheckMs <= 0) {
      throw httpError(400, 'INVALID_AUTH_CHECK_MS', 'authCheckMs must be a positive number');
    }
    if (!Number.isInteger(jwtTtlSeconds) || jwtTtlSeconds < 60 || jwtTtlSeconds > 86400) {
      throw httpError(400, 'INVALID_JWT_TTL', 'jwtTtlSeconds must be between 60 and 86400');
    }
    if (breakGlass && !breakGlassReason) {
      throw httpError(
        400,
        'BREAK_GLASS_REASON_REQUIRED',
        'breakGlassReason is mandatory when activating break-glass access'
      );
    }

    const policyDigest = crypto
      .createHash('sha256')
      .update(`${ctx.tenantId}:${catchmentId}:${resourceScope}:${breakGlass}:${breakGlassReason}`)
      .digest('hex');

    return {
      catchmentId,
      resourceScope,
      authCheckMs,
      jwtTtlSeconds,
      breakGlass,
      breakGlassReason: breakGlass ? breakGlassReason : null,
      immutableAuditLogged: true,
      kpiMet: authCheckMs < 5,
      policyDigest,
      status: breakGlass ? 'break_glass_active' : 'enforced'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'revoked').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
