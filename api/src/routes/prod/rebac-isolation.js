'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_RELATIONS = new Set(['owner', 'editor', 'viewer', 'clinician', 'supervisor', 'admin']);

const SPEC = {
  featureId: 'R39-F09',
  collection: 'rebac_incidents_f09',
  eventType: 'com.vitatalent.r39.r22_authzed_rebac_tenant_isolation.v1',
  requiredFields: ['subject', 'relation', 'objectType', 'objectId'],
  transformCreate: (body, ctx) => {
    const relation = String(body.relation).trim().toLowerCase();
    if (!ALLOWED_RELATIONS.has(relation)) {
      const err = new Error(`Unsupported ReBAC relation: ${relation}`);
      err.status = 400;
      err.code = 'INVALID_RELATION';
      throw err;
    }
    if (body.targetTenantId && String(body.targetTenantId).trim() !== ctx.tenantId) {
      const err = new Error('Cross-tenant ReBAC tuple assignment is forbidden');
      err.status = 403;
      err.code = 'TENANT_ISOLATION_VIOLATION';
      throw err;
    }
    const subject = String(body.subject).trim();
    const objectType = String(body.objectType).trim();
    const objectId = String(body.objectId).trim();
    const tupleCanonical = `${ctx.tenantId}:${subject}#${relation}@${objectType}:${objectId}`;
    const tupleHashSha256 = crypto.createHash('sha256').update(tupleCanonical).digest('hex');
    const zedToken = `zed_${Date.now()}_${tupleHashSha256.slice(0, 12)}`;
    return {
      subject,
      relation,
      objectType,
      objectId,
      tupleHashSha256,
      zedToken,
      status: 'active'
    };
  },
  transformUpdate: (body) => {
    const status = String(body.status || 'revoked').trim();
    return {
      status,
      zedToken: `zed_${Date.now()}_upd`
    };
  }
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
