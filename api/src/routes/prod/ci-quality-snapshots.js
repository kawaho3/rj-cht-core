'use strict';

const { createFeatureRouter } = require('./create-feature-router');

const evaluateQualityGate = ({ passedCount, failedCount, skippedCount, coveragePct, schemaDrift }) => {
  const passed = passedCount >= 0 && failedCount === 0 && skippedCount === 0 && coveragePct >= 85 && !schemaDrift;
  return passed ? 'PASSED' : 'FAILED';
};

const SPEC = {
  featureId: 'R39-F15',
  collection: 'ci_quality_snapshots_f15',
  eventType: 'com.vitatalent.r39.automated_contract_load_regression_ci_suite.v1',
  requiredFields: ['pipelineRef', 'passedCount', 'failedCount', 'skippedCount', 'coveragePct'],
  transformCreate: (body) => {
    const passedCount = Math.max(0, Number(body.passedCount));
    const failedCount = Math.max(0, Number(body.failedCount));
    const skippedCount = Math.max(0, Number(body.skippedCount));
    const coveragePct = Number(body.coveragePct);
    const schemaDriftDetected = Boolean(body.schemaDriftDetected);
    const gateStatus = evaluateQualityGate({
      passedCount,
      failedCount,
      skippedCount,
      coveragePct,
      schemaDrift: schemaDriftDetected
    });
    return {
      pipelineRef: String(body.pipelineRef).trim(),
      passedCount,
      failedCount,
      skippedCount,
      coveragePct,
      schemaDriftDetected,
      gateStatus,
      status: gateStatus === 'PASSED' ? 'verified' : 'blocked'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'archived').trim()
  })
};

module.exports = {
  SPEC,
  evaluateQualityGate,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
