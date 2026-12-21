'use strict';

const { createFailClosedAuthGuard } = require('./fail-closed-auth-guard');

const createProdAuthComposition = ({ repository, chtAuth, pepper, getSigningSecret }) => {
  const guard = createFailClosedAuthGuard({
    pepper,
    getSigningSecret,
    lookupApiKeyByHash: hash => repository.lookupApiKeyByHash(hash),
    resolveSession: async req => {
      const ctx = await chtAuth.getUserCtx({ headers: { cookie: req.headers.cookie } });
      if (!ctx?.name) {
        return null;
      }
      // Tenant membership and roles come from the server's account documents only.
      const settings = await chtAuth.getUserSettings(ctx);
      const facilities = settings?.facility_id;
      if (!settings || settings.inactive || settings.name !== ctx.name ||
        !Array.isArray(facilities) || facilities.length !== 1 || !Array.isArray(settings.roles)) {
        return null;
      }
      return { name: ctx.name, tenantId: facilities[0], roles: settings.roles };
    }
  });
  return { guard, getSigningSecret };
};

module.exports = { createProdAuthComposition };
