'use strict';

const { createFeatureRouter } = require('./create-feature-router');
const { verify } = require('../../services/prod-receipts');

const SPEC = {
  featureId: 'R39-F03',
  slug: 'fhir-dhis2-bridge',
  collection: 'fhir_dhis2_bridge_f03',
  docType: 'prod_fhir_dhis2_bridge_f03',
  eventType: 'org.cht.prod.fhir_dhis2_bridge.recorded',
  aliasPath: '/api/v2/fhir-dhis2-bridge',
  requiredFields: ['receiptId', 'receiptProof'],
};

const createRouter = deps => createFeatureRouter({
  ...SPEC,
  transformCreate: (body, ctx) => verify(deps.secret, ctx, SPEC.featureId, body)
}, deps);

module.exports = { SPEC, createRouter };
