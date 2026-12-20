'use strict';

const fs = require('fs');
const path = require('path');

const SKIP_FILES = new Set([
  'create-feature-router.js',
  'register-prod-routes.js',
]);

const resolveRouter = (mod, deps) => {
  if (typeof mod === 'function') {
    return mod;
  }
  if (mod && typeof mod.createRouter === 'function') {
    return mod.createRouter(deps);
  }
  return null;
};

const resolveAliases = mod => {
  if (mod && Array.isArray(mod.ALIAS_PATHS)) {
    return mod.ALIAS_PATHS;
  }
  if (mod && mod.SPEC && mod.SPEC.aliasPath) {
    return [mod.SPEC.aliasPath];
  }
  return [];
};

const registerProdRoutes = (app, options = {}) => {
  const routesDir = options.routesDir || __dirname;
  const mounted = [];
  if (!fs.existsSync(routesDir)) {
    return mounted;
  }
  const files = fs.readdirSync(routesDir)
    .filter(name => name.endsWith('.js') && !SKIP_FILES.has(name))
    .sort();

  for (const file of files) {
    const slug = file.slice(0, -3);
    const modPath = path.join(routesDir, file);
    const mod = require(modPath);
    const router = resolveRouter(mod, options.deps || {});
    if (!router) {
      continue;
    }
    const primaryPath = `/api/v2/prod/${slug}`;
    app.use(primaryPath, router);
    mounted.push(primaryPath);

    for (const alias of resolveAliases(mod)) {
      if (typeof alias === 'string' && alias.startsWith('/api/') && alias !== primaryPath) {
        app.use(alias, router);
        mounted.push(alias);
      }
    }
  }
  return mounted;
};

module.exports = {
  registerProdRoutes,
};
