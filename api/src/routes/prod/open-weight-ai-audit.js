'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const COMMERCIAL_SAFE_LICENSES = new Set(['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause']);

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F79',
  collection: 'open_weight_ai_audit_f79',
  eventType: 'com.vitatalent.r39.open_weight_ai_model_research_licensing_audit.v1',
  requiredFields: ['modelName', 'modality', 'weightLicense', 'vramGb', 'roleSummary'],
  transformCreate: (body, ctx) => {
    const modelName = String(body.modelName).trim();
    const modality = String(body.modality).trim();
    const weightLicense = String(body.weightLicense).trim();
    const roleSummary = String(body.roleSummary).trim();
    const vramGb = Number(body.vramGb);

    if (!Number.isFinite(vramGb) || vramGb < 0) {
      throw httpError(400, 'INVALID_VRAM', 'vramGb must be a non-negative number');
    }

    const commercialSafe = COMMERCIAL_SAFE_LICENSES.has(weightLicense);
    if (!commercialSafe && body.allowNonCommercial !== true) {
      throw httpError(
        422,
        'NON_COMMERCIAL_LICENSE_BLOCKED',
        `Weight license '${weightLicense}' is not cleared for commercial production use`
      );
    }

    const cpuCapable = body.cpuCapable === true || vramGb <= 4;
    const auditDigest = crypto
      .createHash('sha256')
      .update(`${ctx.tenantId}:${modelName}:${weightLicense}:${vramGb}:${commercialSafe}`)
      .digest('hex');

    return {
      modelName,
      modality,
      weightLicense,
      commercialSafe,
      cpuCapable,
      vramGb,
      roleSummary,
      kpiMet: commercialSafe,
      auditDigest,
      status: commercialSafe ? 'approved_commercial' : 'research_only_flagged'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'registry_published').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
