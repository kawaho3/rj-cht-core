'use strict';

const { digest } = require('../../services/prod-runtime');
const { resolveGrant } = require('../../services/prod-relationships');
const { createFeatureRouter } = require('./create-feature-router');

const SPEC = {
  featureId: 'R39-F09',
  collection: 'rebac_incidents_f09',
  eventType: 'com.vitatalent.r39.r22_authzed_rebac_tenant_isolation.v1',
  aliasPath: '/api/v2/rj_cht_core/r22-authzed-rebac-tenant-isolation',
  requiredFields: ['subject', 'relation', 'objectType', 'objectId'],
  resolveId: resolveGrant,
  transformCreate: ({ subject, relation, objectType, objectId }, { tenantId }) => ({
    subject, relation, objectType, objectId, status: 'active',
    tupleHashSha256: digest([tenantId, subject, relation, objectType, objectId])
  })
};

module.exports = { SPEC, createRouter: deps => createFeatureRouter(SPEC, deps) };
