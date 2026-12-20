'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_PROFILES = new Set(['HIPAA', 'DPDP', 'HIPAA+DPDP']);

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F71',
  collection: 'ministry_k8s_operator_f71',
  eventType: 'com.vitatalent.r39.multi_tenant_ministry_hipaa_dpdp_k8s_operator.v1',
  requiredFields: ['regionCode', 'complianceProfile', 'vpcCidr', 'kmsKeyAlias', 'compactionCron', 'provisionMinutes'],
  transformCreate: (body, ctx) => {
    const regionCode = String(body.regionCode).trim();
    const complianceProfile = String(body.complianceProfile).trim();
    const vpcCidr = String(body.vpcCidr).trim();
    const kmsKeyAlias = String(body.kmsKeyAlias).trim();
    const compactionCron = String(body.compactionCron).trim();
    const provisionMinutes = Number(body.provisionMinutes);

    if (!ALLOWED_PROFILES.has(complianceProfile)) {
      throw httpError(400, 'INVALID_COMPLIANCE_PROFILE', 'complianceProfile must be HIPAA, DPDP, or HIPAA+DPDP');
    }
    if (!compactionCron) {
      throw httpError(400, 'COMPACTION_CRON_REQUIRED', 'compactionCron is required for automated CouchDB compaction');
    }
    if (!Number.isFinite(provisionMinutes) || provisionMinutes <= 0) {
      throw httpError(400, 'INVALID_PROVISION_MINUTES', 'provisionMinutes must be a positive number');
    }

    const clusterSpecSeal = crypto
      .createHmac('sha256', ctx.encryptionKey)
      .update(`${ctx.tenantId}:${regionCode}:${complianceProfile}:${vpcCidr}:${kmsKeyAlias}:${compactionCron}`)
      .digest('hex');

    return {
      regionCode,
      complianceProfile,
      vpcCidr,
      kmsKeyAlias,
      compactionCron,
      provisionMinutes,
      isolatedVpc: true,
      clusterSpecSeal,
      kpiMet: provisionMinutes < 30,
      status: 'provisioned'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'compaction_verified').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
