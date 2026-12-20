'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const evaluateAdaptiveSampling = (traceId, statusCode, latencyMs, costUsd, headSamplePct = 10) => {
  if (statusCode >= 400) {
    return { sampled: true, samplingReason: 'TAIL_ERROR_100PCT', sloBreached: statusCode >= 500 };
  }
  if (latencyMs >= 500) {
    return { sampled: true, samplingReason: 'TAIL_HIGH_LATENCY_100PCT', sloBreached: true };
  }
  if (costUsd >= 1.0) {
    return { sampled: true, samplingReason: 'TAIL_COST_ANOMALY_100PCT', sloBreached: false };
  }
  const digest = crypto.createHash('sha256').update(traceId).digest();
  const bucket = digest.readUInt16BE(0) % 100;
  return {
    sampled: bucket < headSamplePct,
    samplingReason: bucket < headSamplePct ? 'HEAD_SAMPLE' : 'HEAD_DROPPED',
    sloBreached: false
  };
};

const SPEC = {
  featureId: 'R39-F11',
  collection: 'telemetry_slo_windows_f11',
  eventType: 'com.vitatalent.r39.r07_telemetry_error_usage_metering_hook.v1',
  requiredFields: ['traceId', 'statusCode', 'latencyMs'],
  transformCreate: (body) => {
    const traceId = String(body.traceId).trim();
    const statusCode = Number(body.statusCode);
    const latencyMs = Number(body.latencyMs);
    const costUsd = Number(body.costUsd || 0);
    const decision = evaluateAdaptiveSampling(traceId, statusCode, latencyMs, costUsd);
    return {
      traceId,
      statusCode,
      latencyMs,
      costUsd,
      ...decision,
      sloTargetPct: 99.95,
      status: 'recorded'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'acknowledged').trim()
  })
};

module.exports = {
  SPEC,
  evaluateAdaptiveSampling,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
