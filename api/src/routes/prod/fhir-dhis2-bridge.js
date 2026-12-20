'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_FHIR_TYPES = new Set(['Patient', 'Observation', 'Encounter', 'Immunization', 'Condition']);

const SPEC = {
  featureId: 'R39-F03',
  slug: 'fhir-dhis2-bridge',
  collection: 'fhir_dhis2_bridge_f03',
  docType: 'prod_fhir_dhis2_bridge_f03',
  eventType: 'org.cht.prod.fhir_dhis2_bridge.recorded',
  aliasPath: '/api/v2/fhir-dhis2-bridge',
  requiredFields: ['facilityId', 'fhirResourceType', 'dhis2DataSetId', 'reportingPeriod'],
  transformCreate: (body, ctx) => {
    if (!ALLOWED_FHIR_TYPES.has(body.fhirResourceType)) {
      const err = new Error('Unsupported fhirResourceType');
      err.statusCode = 400;
      err.errorCode = 'INVALID_FHIR_RESOURCE_TYPE';
      throw err;
    }
    const aggregateTotal = Number(body.aggregateTotal);
    if (!Number.isInteger(aggregateTotal) || aggregateTotal < 0) {
      const err = new Error('aggregateTotal must be a non-negative integer');
      err.statusCode = 400;
      err.errorCode = 'INVALID_AGGREGATE_TOTAL';
      throw err;
    }
    const syncDigest = crypto
      .createHash('sha256')
      .update(`${ctx.tenantId}:${body.facilityId}:${body.dhis2DataSetId}:${body.reportingPeriod}:${aggregateTotal}`)
      .digest('hex');
    return {
      facilityId: String(body.facilityId).trim(),
      fhirResourceType: body.fhirResourceType,
      dhis2DataSetId: String(body.dhis2DataSetId).trim(),
      reportingPeriod: String(body.reportingPeriod).trim(),
      aggregateTotal,
      syncDigest,
      status: 'synchronized',
    };
  },
  transformUpdate: body => ({
    status: String(body.status || 'reconciled').trim(),
  }),
};

const createRouter = deps => createFeatureRouter(SPEC, deps);

module.exports = {
  SPEC,
  createRouter,
};
