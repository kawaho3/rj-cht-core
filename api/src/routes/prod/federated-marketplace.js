'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const SUPPORTED_CAPS = new Set([
  'fhir:r4:read',
  'dhis2:aggregate:read',
  'cohort:deidentified:read',
  'alerts:subscribe'
]);

const SPEC = {
  featureId: 'R39-F37',
  collection: 'federation_links_f37',
  eventType: 'com.vitatalent.r39.cross_org_federated_sharing_data_marketplace.v1',
  requiredFields: ['partnerOrgId', 'requestedCapabilities'],
  transformCreate: (body, ctx) => {
    if (body.consentVerified !== true) {
      const err = new Error('Explicit cross-org consentVerified=true is required');
      err.status = 403;
      err.code = 'FEDERATION_CONSENT_REQUIRED';
      throw err;
    }
    if (!Array.isArray(body.requestedCapabilities) || body.requestedCapabilities.length === 0) {
      const err = new Error('requestedCapabilities must be a non-empty array');
      err.status = 400;
      err.code = 'INVALID_CAPABILITIES';
      throw err;
    }
    const negotiated = body.requestedCapabilities
      .map((c) => String(c).trim())
      .filter((c) => SUPPORTED_CAPS.has(c));
    if (negotiated.length === 0) {
      const err = new Error('No mutually supported federation capabilities');
      err.status = 400;
      err.code = 'NO_COMPATIBLE_CAPABILITIES';
      throw err;
    }
    const partnerOrgId = String(body.partnerOrgId).trim();
    const handshakeSha256 = crypto
      .createHash('sha256')
      .update(`${ctx.tenantId}:${partnerOrgId}:${negotiated.sort().join(',')}`)
      .digest('hex');
    return {
      partnerOrgId,
      negotiatedCapabilities: negotiated,
      consentVerified: true,
      handshakeSha256,
      status: 'linked'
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
