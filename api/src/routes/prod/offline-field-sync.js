'use strict';

const { createFeatureRouter } = require('./create-feature-router');
const { verify } = require('../../services/prod-receipts');

const SPEC = {
  featureId: 'R39-F01',
  slug: 'offline-field-sync',
  collection: 'offline_field_sync_f01',
  docType: 'prod_offline_field_sync_f01',
  eventType: 'org.cht.prod.offline_field_sync.recorded',
  aliasPath: '/api/v2/offline-field-sync',
  requiredFields: ['receiptId', 'receiptProof'],
};

const createRouter = deps => createFeatureRouter({
  ...SPEC,
  transformCreate: (body, ctx) => verify(deps.secret, ctx, SPEC.featureId, body)
}, deps);

module.exports = { SPEC, createRouter };
