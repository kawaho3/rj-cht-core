'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_RESOURCES = new Set([
  'Patient',
  'Observation',
  'DiagnosticReport',
  'Encounter',
  'QuestionnaireResponse'
]);

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F77',
  collection: 'open_fhir_mcp_api_f77',
  eventType: 'com.vitatalent.r39.open_clinical_forms_sync_fhir_rest_mcp_api.v1',
  requiredFields: ['resourceType', 'oauthScopes', 'pageLimit', 'monthlyCallCount'],
  transformCreate: (body, ctx) => {
    const resourceType = String(body.resourceType).trim();
    const pageLimit = Number(body.pageLimit);
    const monthlyCallCount = Number(body.monthlyCallCount);

    if (!ALLOWED_RESOURCES.has(resourceType)) {
      throw httpError(400, 'UNSUPPORTED_FHIR_RESOURCE', 'Unsupported FHIR R4 resourceType');
    }
    if (!Array.isArray(body.oauthScopes) || body.oauthScopes.length === 0) {
      throw httpError(403, 'SMART_SCOPE_REQUIRED', 'At least one OAuth2 SMART scope is required');
    }
    if (!Number.isInteger(pageLimit) || pageLimit < 1 || pageLimit > 200) {
      throw httpError(400, 'UNBOUNDED_QUERY_BLOCKED', 'pageLimit must be an integer between 1 and 200');
    }
    if (!Number.isFinite(monthlyCallCount) || monthlyCallCount < 0) {
      throw httpError(400, 'INVALID_CALL_COUNT', 'monthlyCallCount must be non-negative');
    }

    const oauthScopes = body.oauthScopes.map((s) => String(s).trim()).filter(Boolean);
    const cursorToken = body.cursorToken ? String(body.cursorToken).trim() : `cur_${crypto.randomBytes(6).toString('hex')}`;
    const callDigest = crypto
      .createHash('sha256')
      .update(`${ctx.tenantId}:${resourceType}:${oauthScopes.join(',')}:${pageLimit}:${cursorToken}`)
      .digest('hex');

    return {
      resourceType,
      oauthScopes,
      cursorToken,
      pageLimit,
      monthlyCallCount,
      kpiMet: monthlyCallCount >= 10000000,
      callDigest,
      status: 'served'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'metered').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
