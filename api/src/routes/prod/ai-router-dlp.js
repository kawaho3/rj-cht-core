'use strict';

const { encryptField } = require('../../services/prod-runtime');
const { createFeatureRouter } = require('./create-feature-router');

const DLP_PATTERNS = [
  { name: 'EMAIL', regex: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, mask: '[REDACTED_EMAIL]' },
  { name: 'PHONE', regex: /\b(?:\+?\d{1,3}[\s-]?)?\d{10}\b/g, mask: '[REDACTED_PHONE]' },
  { name: 'SECRET_TOKEN', regex: /\b(?:sk-|cht_live_|ghp_)[a-zA-Z0-9_-]{8,}\b/g, mask: '[REDACTED_TOKEN]' }
];

const redactDlp = (input) => {
  let redacted = String(input);
  const hits = [];
  for (const rule of DLP_PATTERNS) {
    const matches = redacted.match(rule.regex);
    if (matches && matches.length > 0) {
      hits.push({ rule: rule.name, count: matches.length });
      redacted = redacted.replace(rule.regex, rule.mask);
    }
  }
  return { redacted, hits, hitCount: hits.reduce((sum, h) => sum + h.count, 0) };
};

const selectParetoModel = (tier) => {
  if (tier === 'fast') {
    return { selectedTier: 'fast', selectedModel: 'router-lite-v2', estimatedCostUsd: 0.0004 };
  }
  if (tier === 'reasoning') {
    return { selectedTier: 'reasoning', selectedModel: 'router-pro-reasoner-v2', estimatedCostUsd: 0.0065 };
  }
  return { selectedTier: 'balanced', selectedModel: 'router-balanced-v2', estimatedCostUsd: 0.0018 };
};

const SPEC = {
  featureId: 'R39-F10',
  collection: 'ai_routing_traces_f10',
  eventType: 'com.vitatalent.r39.r38_unified_ai_router_dlp_guardrails.v1',
  requiredFields: ['prompt', 'tier'],
  transformCreate: (body, ctx) => {
    const dlp = redactDlp(body.prompt);
    const hasSecret = dlp.hits.some((h) => h.rule === 'SECRET_TOKEN');
    if (hasSecret && body.blockOnSecret !== false) {
      const err = new Error('DLP guardrail blocked raw secret token in AI prompt');
      err.status = 403;
      err.code = 'DLP_SECRET_BLOCKED';
      throw err;
    }
    const routeChoice = selectParetoModel(String(body.tier).trim().toLowerCase());
    const enc = encryptField(dlp.redacted, ctx.encryptionKey);
    return {
      ...routeChoice,
      dlpHitCount: dlp.hitCount,
      dlpCategories: dlp.hits.map((h) => h.rule),
      dlpBlocked: false,
      promptCiphertext: enc.ciphertext,
      promptIv: enc.iv,
      promptTag: enc.tag,
      status: 'routed'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'completed').trim()
  })
};

module.exports = {
  SPEC,
  redactDlp,
  selectParetoModel,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
