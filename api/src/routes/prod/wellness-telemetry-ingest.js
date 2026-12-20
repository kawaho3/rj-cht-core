'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F56',
  collection: 'wellness_telemetry_f56',
  eventType: 'com.vitatalent.r39.r14_opt_in_consumer_wellness_telemetry_ingest.v1',
  requiredFields: ['patientRef', 'sourceApp', 'metrics'],
  transformCreate: (body) => {
    const patientRef = String(body.patientRef).trim();
    const sourceApp = String(body.sourceApp).trim();

    if (body.optInConsent !== true) {
      throw httpError(
        403,
        'WELLNESS_OPT_IN_REQUIRED',
        'Explicit patient opt-in consent is required for R14 consumer wellness telemetry'
      );
    }
    if (
      !body.metrics ||
      typeof body.metrics !== 'object' ||
      Array.isArray(body.metrics) ||
      Object.keys(body.metrics).length < 1
    ) {
      throw httpError(400, 'INVALID_METRICS', 'metrics must be a non-empty JSON object');
    }

    const telemetryDigest = crypto
      .createHash('sha256')
      .update(`${patientRef}:${sourceApp}:${JSON.stringify(body.metrics)}`)
      .digest('hex');

    return {
      patientRef,
      sourceApp,
      optInConsent: true,
      readOnlyObservation: true,
      fhirResourceType: 'Observation',
      trendAnomalyFlagged: body.trendAnomalyFlagged === true,
      metrics: body.metrics,
      kpiMet: true,
      telemetryDigest,
      status: 'ingested'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'clinician_reviewed').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
