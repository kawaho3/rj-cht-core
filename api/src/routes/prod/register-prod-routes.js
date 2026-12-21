'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { describe, descriptor, sendError } = require('./create-feature-router');

const registerProdRoutes = (app, options = {}) => {
  const dir = options.routesDir || __dirname;
  const runtime = options.deps;
  const mounted = [];
  const features = [];
  const used = new Set(['/api/v2/prod/catalog']);
  if (!fs.existsSync(dir)) {
    return mounted;
  }
  const files = fs.readdirSync(dir).filter(name => name.endsWith('.js') &&
    !['create-feature-router.js', 'register-prod-routes.js'].includes(name)).sort();
  for (const file of files) {
    const slug = file.slice(0, -3);
    const mod = require(path.join(dir, file));
    const spec = mod.SPEC;
    const policy = runtime?.policies?.[slug];
    if (spec && !policy) {
      continue;
    }
    if (!spec && !options.routesDir) {
      throw new Error('Missing feature specification for ' + slug);
    }
    const primary = '/api/v2/prod/' + slug;
    const aliases = [...(mod.ALIAS_PATHS || []), spec?.aliasPath, policy?.alias].filter(Boolean);
    if (spec) {
      if (features.some(f => f.featureId === spec.featureId || f.collection === spec.collection)) {
        throw new Error('Duplicate feature identity');
      }
      features.push({ ...descriptor(spec, slug, policy), collection: spec.collection });
    }
    const router = mod.createRouter({ ...runtime, slug, policy });
    for (const route of new Set([primary, ...aliases])) {
      if (used.has(route) || !/^\/api\/v2\/(?:prod\/|rj_cht_core\/)?[a-z0-9-]+$/.test(route) ||
        (route !== primary && !options.routesDir && !route.startsWith('/api/v2/rj_cht_core/') &&
          route !== '/api/v2/' + slug)) {
        throw new Error('Invalid or duplicate feature route');
      }
      used.add(route);
      app.use(route, router);
      mounted.push(route);
    }
  }

  if (runtime) {
    if (Object.keys(runtime.policies).length !== features.length) {
      throw new Error('Configured feature is not installed');
    }
    app.get('/api/v2/prod/catalog', runtime.authComp.guard(), async (req, res) => {
      await runtime.resilience.consumeRateToken(req.principal.tenantId);
      const visible = features.filter(f => f.readRoles.some(role => req.principal.roles.includes(role)));
      res.json({ features: visible.map(f => describe(f, req.principal)) });
    }, sendError);
  } else if (!options.routesDir) {
    app.get('/api/v2/prod/catalog', (req, res) => res.set('Cache-Control', 'no-store').json({ features: [] }));
  }
  if (!options.routesDir) {
    app.use(['/api/v2/prod', '/api/v2/rj_cht_core'], (req, res) => res.sendStatus(404));
  }
  return mounted;
};

module.exports = { registerProdRoutes };
