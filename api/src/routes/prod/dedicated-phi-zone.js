'use strict';

const { createFeatureRouter } = require('./create-feature-router');
const { verify } = require('../../services/prod-receipts');

const SPEC = {
  featureId: 'R39-F02',
  slug: 'dedicated-phi-zone',
  collection: 'dedicated_phi_zone_f02',
  docType: 'prod_dedicated_phi_zone_f02',
  eventType: 'org.cht.prod.dedicated_phi_zone.recorded',
  aliasPath: '/api/v2/dedicated-phi-zone',
  requiredFields: ['receiptId', 'receiptProof'],
};

const createRouter = deps => createFeatureRouter({
  ...SPEC,
  transformCreate: (body, ctx) => verify(deps.secret, ctx, SPEC.featureId, body)
}, deps);

module.exports = { SPEC, createRouter };
