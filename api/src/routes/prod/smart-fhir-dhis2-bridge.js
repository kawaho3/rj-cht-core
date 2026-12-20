'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_RESOURCES = new Set(['Patient', 'Observation', 'Encounter', 'Immunization', 'Condition']);
const ALLOWED_DIRECTIONS = new Set(['inbound', 'outbound', 'bidirectional']);

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F47',
  collection: 'smart_fhir_dhis2_f47',
  eventType: 'com.vitatalent.r39.bidirectional_smart_on_fhir_r4_dhis2_bridge.v1',
  requiredFields: ['resourceType', 'direction', 'dhis2OrgUnitId', 'ifMatchEtag', 'transformLatencyMs'],
  transformCreate: (body) => {
    const resourceType = String(body.resourceType).trim();
    const direction = String(body.direction).trim().toLowerCase();
    const dhis2OrgUnitId = String(body.dhis2OrgUnitId).trim();
    const ifMatchEtag = String(body.ifMatchEtag).trim();
    const transformLatencyMs = Number(body.transformLatencyMs);

    if (!ALLOWED_RESOURCES.has(resourceType)) {
      throw httpError(400, 'INVALID_FHIR_RESOURCE', `Unsupported FHIR R4 resourceType: ${resourceType}`);
    }
    if (!ALLOWED_DIRECTIONS.has(direction)) {
      throw httpError(400, 'INVALID_SYNC_DIRECTION', `Unsupported direction: ${direction}`);
    }
    if (!Number.isFinite(transformLatencyMs) || transformLatencyMs <= 0) {
      throw httpError(400, 'INVALID_TRANSFORM_LATENCY', 'transformLatencyMs must be a positive number');
    }
    if (body.consentScoped !== true) {
      throw httpError(
        403,
        'CONSENT_SCOPED_SYNC_REQUIRED',
        'R22 consent-scoped sync is mandatory for SMART-on-FHIR and DHIS2 bridge'
      );
    }

    const schemaConflict = body.schemaConflict === true;
    const fhirBundleDigest = crypto
      .createHash('sha256')
      .update(`${resourceType}:${direction}:${dhis2OrgUnitId}:${ifMatchEtag}`)
      .digest('hex');

    return {
      resourceType,
      direction,
      dhis2OrgUnitId,
      ifMatchEtag,
      transformLatencyMs,
      consentScoped: true,
      schemaConflict,
      kpiMet: transformLatencyMs < 300,
      fhirBundleDigest,
      status: schemaConflict ? 'dead_letter' : 'synced'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'reconciled').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
