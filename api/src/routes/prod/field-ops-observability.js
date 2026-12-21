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
  featureId: 'R39-F75',
  collection: 'field_ops_observability_f75',
  eventType: 'com.vitatalent.r39.r07_field_operations_sync_health_observability.v1',
  requiredFields: ['deviceId', 'syncLagMinutes', 'crashCount', 'smsQueueDepth', 'batchedWifiUpload'],
  transformCreate: (body, ctx) => {
    if (body.phiIncluded === true || body.patientName) {
      throw httpError(400, 'ZERO_PHI_VIOLATION', 'Field ops telemetry must contain zero PHI');
    }

    const deviceId = String(body.deviceId).trim();
    const syncLagMinutes = Number(body.syncLagMinutes);
    const crashCount = Number(body.crashCount);
    const smsQueueDepth = Number(body.smsQueueDepth);
    const batchedWifiUpload = body.batchedWifiUpload === true;

    if (!Number.isFinite(syncLagMinutes) || syncLagMinutes < 0) {
      throw httpError(400, 'INVALID_SYNC_LAG', 'syncLagMinutes must be a non-negative number');
    }
    if (!Number.isInteger(crashCount) || crashCount < 0) {
      throw httpError(400, 'INVALID_CRASH_COUNT', 'crashCount must be a non-negative integer');
    }
    if (!Number.isInteger(smsQueueDepth) || smsQueueDepth < 0) {
      throw httpError(400, 'INVALID_SMS_QUEUE', 'smsQueueDepth must be a non-negative integer');
    }

    const deadDeviceAlert = syncLagMinutes >= 15 || crashCount >= 3;
    const telemetryDigest = crypto
      .createHash('sha256')
      .update(`${ctx.tenantId}:${deviceId}:${syncLagMinutes}:${crashCount}:${smsQueueDepth}`)
      .digest('hex');

    return {
      deviceId,
      syncLagMinutes,
      crashCount,
      smsQueueDepth,
      batchedWifiUpload,
      deadDeviceAlert,
      zeroPhiVerified: true,
      kpiMet: batchedWifiUpload,
      telemetryDigest,
      status: deadDeviceAlert ? 'dead_device_alert' : 'healthy'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'it_acknowledged').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
