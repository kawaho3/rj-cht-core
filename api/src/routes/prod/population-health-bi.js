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
  featureId: 'R39-F57',
  collection: 'population_bi_f57',
  eventType: 'com.vitatalent.r39.r37_population_health_outbreak_bi_connector.v1',
  requiredFields: ['districtId', 'cohortSize', 'pipelineLatencySec', 'indicatorCounts'],
  transformCreate: (body) => {
    const districtId = String(body.districtId).trim();
    const cohortSize = Number(body.cohortSize);
    const pipelineLatencySec = Number(body.pipelineLatencySec);

    if (!Number.isInteger(cohortSize) || cohortSize < 1) {
      throw httpError(400, 'INVALID_COHORT_SIZE', 'cohortSize must be a positive integer');
    }
    if (cohortSize < 10) {
      throw httpError(
        403,
        'K_ANONYMITY_VIOLATION',
        'R37 Population Health BI enforces k-anonymity >= 10 per cohort'
      );
    }
    if (body.deIdentified !== true) {
      throw httpError(
        403,
        'DEIDENTIFICATION_REQUIRED',
        'Strict de-identification ETL is required before publishing to R37 BI'
      );
    }
    if (!Number.isFinite(pipelineLatencySec) || pipelineLatencySec <= 0) {
      throw httpError(400, 'INVALID_PIPELINE_LATENCY', 'pipelineLatencySec must be a positive number');
    }
    if (
      !body.indicatorCounts ||
      typeof body.indicatorCounts !== 'object' ||
      Array.isArray(body.indicatorCounts) ||
      Object.keys(body.indicatorCounts).length < 1
    ) {
      throw httpError(400, 'INVALID_INDICATORS', 'indicatorCounts must be a non-empty JSON object');
    }

    const aggregateDigest = crypto
      .createHash('sha256')
      .update(`${districtId}:${cohortSize}:${JSON.stringify(body.indicatorCounts)}`)
      .digest('hex');

    return {
      districtId,
      cohortSize,
      deIdentified: true,
      kAnonymityMet: true,
      pipelineLatencySec,
      kpiMet: pipelineLatencySec < 300,
      indicatorCounts: body.indicatorCounts,
      aggregateDigest,
      status: 'published'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'refreshed').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
