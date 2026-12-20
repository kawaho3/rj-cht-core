'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const HIGH_RISK_TOOLS = new Set(['patient_export', 'bulk_delete', 'billing_refund', 'config_override']);
const HITL_TRANSITIONS = {
  pending_approval: new Set(['approved', 'rejected']),
  approved: new Set(['executed', 'rejected']),
  auto_approved: new Set(['executed']),
  rejected: new Set([]),
  executed: new Set([])
};

const SPEC = {
  featureId: 'R39-F12',
  collection: 'mcp_tool_invocations_f12',
  eventType: 'com.vitatalent.r39.typed_mcp_server_tool_schema_contract.v1',
  requiredFields: ['toolName', 'schemaVersion', 'capabilityToken', 'params'],
  transformCreate: (body) => {
    if (!body.params || typeof body.params !== 'object' || Array.isArray(body.params)) {
      const err = new Error('MCP tool params must be a JSON object');
      err.status = 400;
      err.code = 'INVALID_TOOL_PARAMS';
      throw err;
    }
    const toolName = String(body.toolName).trim();
    const capabilityHashSha256 = crypto
      .createHash('sha256')
      .update(String(body.capabilityToken))
      .digest('hex');
    const riskLevel = HIGH_RISK_TOOLS.has(toolName) ? 'high' : 'low';
    return {
      toolName,
      schemaVersion: String(body.schemaVersion).trim(),
      capabilityHashSha256,
      riskLevel,
      hitlState: riskLevel === 'high' ? 'pending_approval' : 'auto_approved',
      paramsSummaryKeys: Object.keys(body.params).sort(),
      status: riskLevel === 'high' ? 'awaiting_human_approval' : 'ready'
    };
  },
  transformUpdate: (body) => {
    const fromState = String(body.currentState || 'pending_approval').trim();
    const nextState = String(body.nextState || 'approved').trim();
    const allowed = HITL_TRANSITIONS[fromState];
    if (!allowed || !allowed.has(nextState)) {
      const err = new Error(`Invalid HITL state transition: ${fromState} -> ${nextState}`);
      err.status = 409;
      err.code = 'INVALID_HITL_TRANSITION';
      throw err;
    }
    return {
      hitlState: nextState,
      status: nextState
    };
  }
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
