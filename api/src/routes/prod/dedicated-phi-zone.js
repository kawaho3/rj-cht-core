'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');
const { encryptField } = require('../../services/prod-runtime');

const SPEC = {
  featureId: 'R39-F02',
  slug: 'dedicated-phi-zone',
  collection: 'dedicated_phi_zone_f02',
  docType: 'prod_dedicated_phi_zone_f02',
  eventType: 'org.cht.prod.dedicated_phi_zone.recorded',
  aliasPath: '/api/v2/dedicated-phi-zone',
  requiredFields: ['archiveId', 'vpcZone', 'xformPayload'],
  transformCreate: (body, ctx) => {
    if (body.clientEncrypted !== true) {
      const err = new Error('clientEncrypted must be true for dedicated PHI zone');
      err.statusCode = 403;
      err.errorCode = 'CLIENT_ENCRYPTION_REQUIRED';
      throw err;
    }
    if (!body.xformPayload || typeof body.xformPayload !== 'object' || Array.isArray(body.xformPayload)) {
      const err = new Error('xformPayload must be a JSON object');
      err.statusCode = 400;
      err.errorCode = 'INVALID_XFORM_PAYLOAD';
      throw err;
    }
    const encrypted = encryptField(JSON.stringify(body.xformPayload), ctx.encryptionKey);
    const archiveDigest = crypto
      .createHash('sha256')
      .update(`${ctx.tenantId}:${body.archiveId}:${body.vpcZone}:${encrypted.ciphertext}`)
      .digest('hex');
    return {
      archiveId: String(body.archiveId).trim(),
      vpcZone: String(body.vpcZone).trim(),
      clientEncrypted: true,
      encryptedArchive: encrypted,
      archiveDigest,
      status: 'isolated',
    };
  },
  transformUpdate: body => ({
    status: String(body.status || 'verified').trim(),
  }),
};

const createRouter = deps => createFeatureRouter(SPEC, deps);

module.exports = {
  SPEC,
  createRouter,
};
