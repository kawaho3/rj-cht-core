'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const MAX_AGENT_STEPS = 15;
const MAX_BUDGET_USD = 25;

const SPEC = {
  featureId: 'R39-F35',
  collection: 'autonomous_agent_runs_f35',
  eventType: 'com.vitatalent.r39.self_optimizing_autonomous_domain_agent_v2.v1',
  requiredFields: ['goalPrompt', 'maxSteps', 'budgetCapUsd', 'sandboxSpinupMs'],
  transformCreate: (body) => {
    const maxSteps = Number(body.maxSteps);
    if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > MAX_AGENT_STEPS) {
      const err = new Error(`maxSteps must be between 1 and ${MAX_AGENT_STEPS}`);
      err.status = 400;
      err.code = 'INVALID_MAX_STEPS';
      throw err;
    }
    const budgetCapUsd = Number(body.budgetCapUsd);
    if (!Number.isFinite(budgetCapUsd) || budgetCapUsd <= 0 || budgetCapUsd > MAX_BUDGET_USD) {
      const err = new Error(`budgetCapUsd must be > 0 and <= ${MAX_BUDGET_USD}`);
      err.status = 400;
      err.code = 'INVALID_BUDGET_CAP';
      throw err;
    }
    const sandboxSpinupMs = Math.max(1, Number(body.sandboxSpinupMs));
    const goalHashSha256 = crypto
      .createHash('sha256')
      .update(String(body.goalPrompt))
      .digest('hex');
    return {
      goalHashSha256,
      maxSteps,
      budgetCapUsd,
      sandboxSpinupMs,
      slaMet: sandboxSpinupMs < 1500,
      status: 'planned'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'completed').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
