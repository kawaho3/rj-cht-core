'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_PROTOCOLS = new Set(['saml2', 'oidc']);
const ALLOWED_ROLES = new Set(['chw', 'clinician', 'supervisor', 'admin']);

const SPEC = {
  featureId: 'R39-F27',
  collection: 'enterprise_scim_sync_f27',
  eventType: 'com.vitatalent.r39.sso_saml_oidc_scim_immutable_audit_log.v1',
  requiredFields: ['idpProtocol', 'scimGroupId', 'mappedRole', 'memberIds'],
  transformCreate: (body, ctx) => {
    const idpProtocol = String(body.idpProtocol).trim().toLowerCase();
    if (!ALLOWED_PROTOCOLS.has(idpProtocol)) {
      const err = new Error(`Unsupported SSO protocol: ${idpProtocol}`);
      err.status = 400;
      err.code = 'INVALID_IDP_PROTOCOL';
      throw err;
    }
    const mappedRole = String(body.mappedRole).trim().toLowerCase();
    if (!ALLOWED_ROLES.has(mappedRole)) {
      const err = new Error(`Unsupported mapped SCIM role: ${mappedRole}`);
      err.status = 400;
      err.code = 'INVALID_MAPPED_ROLE';
      throw err;
    }
    if (!Array.isArray(body.memberIds)) {
      const err = new Error('memberIds must be an array');
      err.status = 400;
      err.code = 'INVALID_MEMBER_IDS';
      throw err;
    }
    const prevHash = String(body.prevAuditHash || 'GENESIS');
    const auditChainSha256 = crypto
      .createHash('sha256')
      .update(`${prevHash}:${ctx.tenantId}:${idpProtocol}:${body.scimGroupId}:${mappedRole}:${body.memberIds.length}`)
      .digest('hex');
    return {
      idpProtocol,
      scimGroupId: String(body.scimGroupId).trim(),
      mappedRole,
      memberCount: body.memberIds.length,
      auditChainSha256,
      status: 'synced'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'reconciled').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
