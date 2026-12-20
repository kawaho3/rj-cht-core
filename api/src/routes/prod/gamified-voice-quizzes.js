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
  featureId: 'R39-F70',
  collection: 'gamified_voice_quizzes_f70',
  eventType: 'com.vitatalent.r39.offline_gamified_micro_learning_voice_quizzes.v1',
  requiredFields: ['chwId', 'moduleId', 'audioLocale', 'scorePct', 'streakDays', 'localSyncToken'],
  transformCreate: (body, ctx) => {
    const chwId = String(body.chwId).trim();
    const moduleId = String(body.moduleId).trim();
    const audioLocale = String(body.audioLocale).trim();
    const localSyncToken = String(body.localSyncToken).trim();
    const scorePct = Number(body.scorePct);
    const streakDays = Number(body.streakDays);

    if (!Number.isFinite(scorePct) || scorePct < 0 || scorePct > 100) {
      throw httpError(400, 'INVALID_SCORE', 'scorePct must be between 0 and 100');
    }
    if (!Number.isInteger(streakDays) || streakDays < 0) {
      throw httpError(400, 'INVALID_STREAK', 'streakDays must be a non-negative integer');
    }

    const passed = scorePct > 80;
    const supervisorKudosTriggered = streakDays >= 7 || scorePct >= 90;
    const remediationRequired = !passed;
    const attemptDigest = crypto
      .createHash('sha256')
      .update(`${ctx.tenantId}:${chwId}:${moduleId}:${scorePct}:${localSyncToken}`)
      .digest('hex');

    return {
      chwId,
      moduleId,
      audioLocale,
      scorePct,
      streakDays,
      passed,
      supervisorKudosTriggered,
      remediationRequired,
      kpiMet: passed,
      attemptDigest,
      status: passed ? 'passed_synced' : 'remediation_queued'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'r19_credit_awarded').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
