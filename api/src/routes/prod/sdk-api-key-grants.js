'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_SDKS = new Set(['typescript', 'python', 'go', 'grpc', 'openapi']);

const SPEC = {
  featureId: 'R39-F16',
  collection: 'api_key_grants_f16',
  eventType: 'com.vitatalent.r39.frozen_v1_0_openapi_grpc_typed_client_sdks.v1',
  requiredFields: ['rawApiKey', 'scopes', 'sdkTarget'],
  transformCreate: (body) => {
    const sdkTarget = String(body.sdkTarget).trim().toLowerCase();
    if (!ALLOWED_SDKS.has(sdkTarget)) {
      const err = new Error(`Unsupported SDK target: ${sdkTarget}`);
      err.status = 400;
      err.code = 'INVALID_SDK_TARGET';
      throw err;
    }
    if (!Array.isArray(body.scopes) || body.scopes.length === 0) {
      const err = new Error('At least one API key scope is required');
      err.status = 400;
      err.code = 'INVALID_SCOPES';
      throw err;
    }
    const keyHashSha256 = crypto
      .createHash('sha256')
      .update(String(body.rawApiKey))
      .digest('hex');
    return {
      contractVersion: '1.0.0',
      sdkTarget,
      scopes: body.scopes.map(String),
      keyHashSha256,
      status: 'active'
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
