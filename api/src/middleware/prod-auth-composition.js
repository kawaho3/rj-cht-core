'use strict';

const { createFailClosedAuthGuard } = require('./fail-closed-auth-guard');

const createProdAuthComposition = (deps = {}) => {
  const repository = deps.repository;
  const chtAuth = deps.chtAuth || null;
  const getSigningSecret = typeof deps.getSigningSecret === 'function'
    ? deps.getSigningSecret
    : () => process.env.CHT_AUTH_SIGNING_SECRET || '';
  const getEncryptionKey = typeof deps.getEncryptionKey === 'function'
    ? deps.getEncryptionKey
    : () => process.env.CHT_ENCRYPTION_KEY || '';

  const guard = createFailClosedAuthGuard({
    lookupApiKeyByHash: repository ? (hash) => repository.lookupApiKeyByHash(hash) : null,
    resolveSession: async (req) => {
      if (!chtAuth || typeof chtAuth.getUserCtx !== 'function') {
        return null;
      }
      const userCtx = await chtAuth.getUserCtx(req);
      if (!userCtx || !userCtx.name) {
        return null;
      }
      return {
        name: userCtx.name,
        tenantId: userCtx.facility_id || userCtx.tenantId || 'default-tenant',
        roles: Array.isArray(userCtx.roles) ? userCtx.roles : []
      };
    },
    getSigningSecret
  });

  return {
    guard,
    getSigningSecret,
    getEncryptionKey
  };
};

module.exports = {
  createProdAuthComposition
};
