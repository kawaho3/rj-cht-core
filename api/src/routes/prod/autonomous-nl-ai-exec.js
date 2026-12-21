'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_MCP_TOOLS = new Set([
  'compile_offline_chw_form',
  'author_sentinel_triage_rule',
  'sync_pouchdb_hipaa_vpc',
  'dispatch_sms_care_workflow',
  'aggregate_district_health_kpis'
]);

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F80',
  collection: 'autonomous_nl_ai_exec_f80',
  eventType: 'com.vitatalent.r39.autonomous_natural_language_ai_execution.v1',
  requiredFields: [
    'mcpTool',
    'nlPrompt',
    'hipaaVpcIsolated',
    'zeroPublicCloudLlmEgress',
    'noAutonomousClinicalDiagnosis'
  ],
  transformCreate: (body, ctx) => {
    const mcpTool = String(body.mcpTool).trim();
    const nlPrompt = String(body.nlPrompt).trim();

    if (!ALLOWED_MCP_TOOLS.has(mcpTool)) {
      throw httpError(400, 'UNSUPPORTED_MCP_TOOL', 'mcpTool is not in the allowlisted cht-hipaa-mcp registry');
    }
    if (body.hipaaVpcIsolated !== true || body.zeroPublicCloudLlmEgress !== true) {
      throw httpError(
        403,
        'HIPAA_VPC_ISOLATION_VIOLATION',
        'Strict HIPAA VPC isolation and zero public cloud LLM egress are mandatory'
      );
    }
    if (body.noAutonomousClinicalDiagnosis !== true) {
      throw httpError(
        403,
        'AUTONOMOUS_DIAGNOSIS_BLOCKED',
        'Autonomous clinical diagnosis is strictly forbidden'
      );
    }

    const planHash = crypto
      .createHash('sha256')
      .update(`${ctx.tenantId}:${mcpTool}:${nlPrompt}`)
      .digest('hex');

    return {
      mcpTool,
      hipaaVpcIsolated: true,
      zeroPublicCloudLlmEgress: true,
      noAutonomousClinicalDiagnosis: true,
      humanReviewRequired: true,
      planHash,
      kpiMet: true,
      status: 'queued_durable_r03'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'executed_verified').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
