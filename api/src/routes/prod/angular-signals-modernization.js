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
  featureId: 'R39-F43',
  collection: 'ui_zoneless_profiles_f43',
  eventType: 'com.vitatalent.r39.angular_19_signals_zoneless_modernization.v1',
  requiredFields: ['moduleKey', 'baselineFrameMs', 'currentFrameMs', 'batteryBurnReductionPct'],
  transformCreate: (body) => {
    const moduleKey = String(body.moduleKey).trim();
    const baselineFrameMs = Number(body.baselineFrameMs);
    const currentFrameMs = Number(body.currentFrameMs);
    const batteryBurnReductionPct = Number(body.batteryBurnReductionPct);

    if (!Number.isFinite(baselineFrameMs) || baselineFrameMs <= 0) {
      throw httpError(400, 'INVALID_BASELINE_FRAME', 'baselineFrameMs must be a positive number');
    }
    if (!Number.isFinite(currentFrameMs) || currentFrameMs <= 0) {
      throw httpError(400, 'INVALID_CURRENT_FRAME', 'currentFrameMs must be a positive number');
    }
    if (
      !Number.isFinite(batteryBurnReductionPct) ||
      batteryBurnReductionPct < 0 ||
      batteryBurnReductionPct > 100
    ) {
      throw httpError(
        400,
        'INVALID_BATTERY_PCT',
        'batteryBurnReductionPct must be between 0 and 100'
      );
    }

    const frameReductionPct = Number(
      (((baselineFrameMs - currentFrameMs) / baselineFrameMs) * 100).toFixed(2)
    );
    const profileDigest = crypto
      .createHash('sha256')
      .update(`${moduleKey}:${baselineFrameMs}:${currentFrameMs}:${batteryBurnReductionPct}`)
      .digest('hex');

    return {
      moduleKey,
      angularVersion: '19',
      zonelessEnabled: body.zonelessEnabled !== false,
      signalsAdopted: body.signalsAdopted !== false,
      legacyShimEnabled: body.legacyShimEnabled === true,
      baselineFrameMs,
      currentFrameMs,
      frameReductionPct,
      batteryBurnReductionPct,
      kpiMet: batteryBurnReductionPct >= 50,
      zeroTelemetryVerified: true,
      profileDigest,
      status: 'active'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'rolled_out').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
