'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_CLUSTER_LEVELS = new Set(['catchment', 'facility']);

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F69',
  collection: 'cluster_rct_lab_f69',
  eventType: 'com.vitatalent.r39.r16_cluster_randomized_intervention_a_b_lab.v1',
  requiredFields: ['trialCode', 'clusterLevel', 'catchmentIds', 'armNames', 'irbAnonymized', 'readoutSpeedupFactor'],
  transformCreate: (body, ctx) => {
    const trialCode = String(body.trialCode).trim();
    const clusterLevel = String(body.clusterLevel).trim().toLowerCase();
    const readoutSpeedupFactor = Number(body.readoutSpeedupFactor);

    if (!ALLOWED_CLUSTER_LEVELS.has(clusterLevel)) {
      throw httpError(
        400,
        'SPILLOVER_RISK_UNIT_LEVEL',
        'clusterLevel must be catchment or facility to prevent spillover bias'
      );
    }
    if (body.irbAnonymized !== true) {
      throw httpError(403, 'IRB_ANONYMIZATION_REQUIRED', 'irbAnonymized must be true for RCT cohort readout');
    }
    if (!Array.isArray(body.catchmentIds) || body.catchmentIds.length < 2) {
      throw httpError(400, 'INVALID_CATCHMENTS', 'catchmentIds must include at least 2 clusters');
    }
    if (!Array.isArray(body.armNames) || body.armNames.length < 2) {
      throw httpError(400, 'INVALID_ARMS', 'armNames must include at least 2 intervention arms');
    }
    if (!Number.isFinite(readoutSpeedupFactor) || readoutSpeedupFactor <= 0) {
      throw httpError(400, 'INVALID_SPEEDUP', 'readoutSpeedupFactor must be a positive number');
    }

    const arms = body.armNames.map((a) => String(a).trim()).filter(Boolean);
    const armAssignments = {};
    for (const rawId of body.catchmentIds) {
      const cid = String(rawId).trim();
      const digest = crypto
        .createHash('sha256')
        .update(`${ctx.tenantId}:${trialCode}:${cid}`)
        .digest();
      armAssignments[cid] = arms[digest.readUInt32BE(0) % arms.length];
    }

    const trialDigest = crypto
      .createHash('sha256')
      .update(`${ctx.tenantId}:${trialCode}:${JSON.stringify(armAssignments)}`)
      .digest('hex');

    return {
      trialCode,
      clusterLevel,
      armAssignments,
      irbAnonymized: true,
      readoutSpeedupFactor,
      kpiMet: readoutSpeedupFactor >= 3,
      trialDigest,
      status: 'randomized'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'readout_published').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
