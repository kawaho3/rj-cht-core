'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const isSuspiciousVisit = (v) => {
  if (!v || typeof v !== 'object' || !String(v.visitId || '').trim()) {
    return true;
  }
  const lat = Number(v.gpsLat);
  const lon = Number(v.gpsLon);
  const dur = Number(v.durationSec);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(dur)) {
    return true;
  }
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) {
    return true;
  }
  return dur < 60;
};

const SPEC = {
  featureId: 'R39-F68',
  collection: 'chw_stipend_ledger_f68',
  eventType: 'com.vitatalent.r39.performance_based_chw_stipend_payout_ledger.v1',
  requiredFields: ['chwId', 'periodMonth', 'verifiedVisits', 'ratePerVisit', 'payoutWindowHours'],
  transformCreate: (body, ctx) => {
    const chwId = String(body.chwId).trim();
    const periodMonth = String(body.periodMonth).trim();
    const ratePerVisit = Number(body.ratePerVisit);
    const payoutWindowHours = Number(body.payoutWindowHours);

    if (!Array.isArray(body.verifiedVisits) || body.verifiedVisits.length === 0) {
      throw httpError(400, 'INVALID_VISITS', 'verifiedVisits must be a non-empty array');
    }
    if (!Number.isFinite(ratePerVisit) || ratePerVisit <= 0) {
      throw httpError(400, 'INVALID_RATE', 'ratePerVisit must be a positive number');
    }
    if (!Number.isFinite(payoutWindowHours) || payoutWindowHours <= 0) {
      throw httpError(400, 'INVALID_PAYOUT_WINDOW', 'payoutWindowHours must be a positive number');
    }

    const flaggedFraudCount = body.verifiedVisits.filter(isSuspiciousVisit).length;
    if (flaggedFraudCount > 0) {
      throw httpError(
        422,
        'FRAUDULENT_VISIT_DETECTED',
        `${flaggedFraudCount} visit(s) failed GPS or minimum duration sanity checks`
      );
    }

    const verifiedVisitCount = body.verifiedVisits.length;
    const totalPayout = Number((verifiedVisitCount * ratePerVisit).toFixed(2));
    const tamperEvidentSeal = crypto
      .createHmac('sha256', ctx.encryptionKey)
      .update(`${ctx.tenantId}:${chwId}:${periodMonth}:${verifiedVisitCount}:${totalPayout}`)
      .digest('hex');

    return {
      chwId,
      periodMonth,
      verifiedVisitCount,
      ratePerVisit,
      totalPayout,
      payoutWindowHours,
      tamperEvidentSeal,
      kpiMet: payoutWindowHours < 24,
      status: 'scheduled_payout'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'paid_mobile_money').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
