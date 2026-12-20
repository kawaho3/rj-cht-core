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
  featureId: 'R39-F67',
  collection: 'epidemic_early_warning_f67',
  eventType: 'com.vitatalent.r39.spatio_temporal_epidemic_early_warning_engine.v1',
  requiredFields: ['syndrome', 'districtCode', 'dailyCounts', 'baselineDailyMean', 'leadTimeDays'],
  transformCreate: (body, ctx) => {
    if (body.piiIncluded === true || body.patientIdentifiers) {
      throw httpError(400, 'PII_FORBIDDEN_IN_SYNDROMIC_SCAN', 'Only de-identified syndromic counts are permitted');
    }

    const syndrome = String(body.syndrome).trim();
    const districtCode = String(body.districtCode).trim();
    const baselineDailyMean = Number(body.baselineDailyMean);
    const leadTimeDays = Number(body.leadTimeDays);

    if (!Array.isArray(body.dailyCounts) || body.dailyCounts.length < 3) {
      throw httpError(400, 'INVALID_DAILY_COUNTS', 'dailyCounts must be an array with at least 3 daily observations');
    }
    const counts = body.dailyCounts.map((n) => Number(n));
    if (counts.some((n) => !Number.isFinite(n) || n < 0)) {
      throw httpError(400, 'INVALID_DAILY_COUNTS', 'all dailyCounts entries must be non-negative numbers');
    }
    if (!Number.isFinite(baselineDailyMean) || baselineDailyMean <= 0) {
      throw httpError(400, 'INVALID_BASELINE', 'baselineDailyMean must be a positive number');
    }
    if (!Number.isFinite(leadTimeDays) || leadTimeDays < 0) {
      throw httpError(400, 'INVALID_LEAD_TIME', 'leadTimeDays must be a non-negative number');
    }

    const totalObserved = counts.reduce((sum, v) => sum + v, 0);
    const expectedTotal = baselineDailyMean * counts.length;
    const scanStatistic = Number((totalObserved / expectedTotal).toFixed(3));

    let maxConsecutive = 0;
    let currentStreak = 0;
    for (const c of counts) {
      if (c >= baselineDailyMean * 1.5) {
        currentStreak += 1;
        if (currentStreak > maxConsecutive) {
          maxConsecutive = currentStreak;
        }
      } else {
        currentStreak = 0;
      }
    }

    const alertTriggered = maxConsecutive >= 3 && scanStatistic >= 1.5;
    const clusterDigest = crypto
      .createHash('sha256')
      .update(`${ctx.tenantId}:${districtCode}:${syndrome}:${counts.join(',')}:${scanStatistic}`)
      .digest('hex');

    return {
      syndrome,
      districtCode,
      dailyCounts: counts,
      baselineDailyMean,
      scanStatistic,
      consecutiveElevatedDays: maxConsecutive,
      alertTriggered,
      leadTimeDays,
      kpiMet: leadTimeDays >= 10,
      clusterDigest,
      status: alertTriggered ? 'alert_active' : 'monitoring'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'triaged_by_moh').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
