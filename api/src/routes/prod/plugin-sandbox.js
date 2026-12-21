'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_CAPABILITIES = new Set([
  'ui:panel',
  'forms:read',
  'reports:read',
  'webhooks:emit',
  'telemetry:log'
]);

const SPEC = {
  featureId: 'R39-F32',
  collection: 'installed_extensions_f32',
  eventType: 'com.vitatalent.r39.sandboxed_plugin_marketplace_hook_runtime.v1',
  requiredFields: ['pluginId', 'semver', 'capabilities'],
  transformCreate: (body) => {
    if (!Array.isArray(body.capabilities) || body.capabilities.length === 0) {
      const err = new Error('Plugin capabilities must be a non-empty array');
      err.status = 400;
      err.code = 'INVALID_CAPABILITIES';
      throw err;
    }
    const caps = body.capabilities.map((c) => String(c).trim());
    const denied = caps.filter((c) => !ALLOWED_CAPABILITIES.has(c));
    if (denied.length > 0) {
      const err = new Error(`Disallowed sandbox capabilities requested: ${denied.join(', ')}`);
      err.status = 403;
      err.code = 'CAPABILITY_DENIED';
      throw err;
    }
    const manifestSha256 = crypto
      .createHash('sha256')
      .update(JSON.stringify({ pluginId: body.pluginId, semver: body.semver, capabilities: caps.sort() }))
      .digest('hex');
    return {
      pluginId: String(body.pluginId).trim(),
      semver: String(body.semver).trim(),
      capabilities: caps,
      manifestSha256,
      status: 'enabled'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'disabled').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
