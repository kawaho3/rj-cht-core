'use strict';

const { createFeatureRouter } = require('./create-feature-router');

const PLAN_QUOTAS = {
  free: 1000,
  pro: 25000,
  team: 100000,
  enterprise: 1000000
};

const SPEC = {
  featureId: 'R39-F20',
  collection: 'billing_entitlements_f20',
  eventType: 'com.vitatalent.r39.stripe_usage_metering_self_serve_billing.v1',
  requiredFields: ['planTier', 'billingWindow', 'meteredUnits'],
  transformCreate: (body) => {
    const planTier = String(body.planTier).trim().toLowerCase();
    const quotaLimit = PLAN_QUOTAS[planTier];
    if (!quotaLimit) {
      const err = new Error(`Unsupported billing planTier: ${planTier}`);
      err.status = 400;
      err.code = 'INVALID_PLAN_TIER';
      throw err;
    }
    const meteredUnits = Number(body.meteredUnits);
    if (!Number.isFinite(meteredUnits) || meteredUnits < 0) {
      const err = new Error('meteredUnits must be a non-negative number');
      err.status = 400;
      err.code = 'INVALID_METERED_UNITS';
      throw err;
    }
    const overageUnits = Math.max(0, meteredUnits - quotaLimit);
    const entitlementAllowed = overageUnits === 0 || Boolean(body.allowOverageBilling);
    if (!entitlementAllowed) {
      const err = new Error('Plan usage quota exceeded; upgrade or enable overage billing');
      err.status = 402;
      err.code = 'QUOTA_EXCEEDED';
      throw err;
    }
    return {
      planTier,
      billingWindow: String(body.billingWindow).trim(),
      meteredUnits,
      quotaLimit,
      overageUnits,
      entitlementAllowed,
      status: overageUnits > 0 ? 'overage_metered' : 'active'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'invoiced').trim()
  })
};

module.exports = {
  SPEC,
  PLAN_QUOTAS,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
