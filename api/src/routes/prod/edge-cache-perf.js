'use strict';

const { createFeatureRouter } = require('./create-feature-router');

const SPEC = {
  featureId: 'R39-F21',
  collection: 'perf_benchmarks_f21',
  eventType: 'com.vitatalent.r39.edge_caching_streaming_latency_optimization.v1',
  requiredFields: ['routeKey', 'baselineP95Ms', 'optimizedP95Ms', 'cacheTtlSec'],
  transformCreate: (body) => {
    const baselineP95Ms = Number(body.baselineP95Ms);
    const optimizedP95Ms = Number(body.optimizedP95Ms);
    const cacheTtlSec = Number(body.cacheTtlSec);
    const invalidBase = !Number.isFinite(baselineP95Ms) || baselineP95Ms <= 0;
    const invalidOpt = !Number.isFinite(optimizedP95Ms) || optimizedP95Ms <= 0;
    if (invalidBase || invalidOpt) {
      const err = new Error('baselineP95Ms and optimizedP95Ms must be positive numbers');
      err.status = 400;
      err.code = 'INVALID_LATENCY_METRICS';
      throw err;
    }
    if (!Number.isInteger(cacheTtlSec) || cacheTtlSec < 5 || cacheTtlSec > 86400) {
      const err = new Error('cacheTtlSec must be an integer between 5 and 86400');
      err.status = 400;
      err.code = 'INVALID_CACHE_TTL';
      throw err;
    }
    const reductionPct = Number((((baselineP95Ms - optimizedP95Ms) / baselineP95Ms) * 100).toFixed(2));
    const slaMet = reductionPct >= 40;
    return {
      routeKey: String(body.routeKey).trim(),
      baselineP95Ms,
      optimizedP95Ms,
      reductionPct,
      cacheTtlSec,
      coalescedRequests: Math.max(0, Number(body.coalescedRequests || 0)),
      slaMet,
      status: slaMet ? 'sla_passed' : 'needs_tuning'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'archived').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
