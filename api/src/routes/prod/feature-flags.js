'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const computeStickyBucket = (tenantId, flagKey, subjectId) => {
  const digest = crypto
    .createHash('sha256')
    .update(`${tenantId}:${flagKey}:${subjectId}`)
    .digest();
  return digest.readUInt16BE(0) % 100;
};

const SPEC = {
  featureId: 'R39-F25',
  collection: 'experiment_flags_f25',
  eventType: 'com.vitatalent.r39.r16_feature_flags_controlled_rollout_sdk.v1',
  requiredFields: ['flagKey', 'subjectId', 'rolloutPct'],
  transformCreate: (body, ctx) => {
    const rolloutPct = Number(body.rolloutPct);
    if (!Number.isInteger(rolloutPct) || rolloutPct < 0 || rolloutPct > 100) {
      const err = new Error('rolloutPct must be an integer between 0 and 100');
      err.status = 400;
      err.code = 'INVALID_ROLLOUT_PCT';
      throw err;
    }
    const flagKey = String(body.flagKey).trim();
    const subjectId = String(body.subjectId).trim();
    const killSwitch = Boolean(body.killSwitch);
    const bucketValue = computeStickyBucket(ctx.tenantId, flagKey, subjectId);
    const enabled = !killSwitch && bucketValue < rolloutPct;
    return {
      flagKey,
      subjectId,
      rolloutPct,
      bucketValue,
      killSwitch,
      enabled,
      status: 'evaluated'
    };
  },
  transformUpdate: (body) => ({
    killSwitch: Boolean(body.killSwitch),
    status: body.killSwitch ? 'killed' : String(body.status || 'updated').trim()
  })
};

module.exports = {
  SPEC,
  computeStickyBucket,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
