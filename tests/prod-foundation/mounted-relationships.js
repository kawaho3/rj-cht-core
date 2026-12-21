'use strict';

const { randomUUID } = require('node:crypto');
const express = require('express');
const { start, readConfiguration } = require('../../api/src/services/prod-foundation');
const { signBearerToken } = require('../../api/src/middleware/fail-closed-auth-guard');
const { createFeatureRouter } = require('../../api/src/routes/prod/create-feature-router');
const { registerProdRoutes } = require('../../api/src/routes/prod/register-prod-routes');
const { projectPending } = require('../../api/src/repositories/prod-postgres-repository');
const { createDatabases } = require('./embedded');

// Use the checked-in feature migration and policy, the production router, PostgreSQL
// and a private PouchDB. Every suite owns the listener, keyring and both stores.
const mount = async (slug, policies) => {
  const { database, connectionString, storage } = createDatabases();
  const tenantId = randomUUID();
  const actorId = randomUUID();
  const config = readConfiguration({
    CHT_PROD_DATABASE_URL: connectionString,
    CHT_AUTH_SIGNING_SECRET: randomUUID(),
    CHT_PROD_API_KEY_PEPPER: randomUUID(),
    CHT_PROD_POLICIES: JSON.stringify(policies),
    CHT_PROD_KEYRING: JSON.stringify({ active: 'test', keys: { test: randomUUID() } })
  });
  const service = await start(config, { vault: database }, undefined, undefined, storage);
  const app = express();
  registerProdRoutes(app, { routesDir: require('node:path').resolve('api/src/routes/prod'), deps: service });
  // Exercise policy enforcement against a separate collection on the same connection.
  await storage.query('CREATE TABLE prod_r39_f00_records (LIKE prod_r39_f09_rebac_isolation INCLUDING ALL)');
  app.use('/api/v2/prod/records', createFeatureRouter({
    featureId: 'R39-F00', collection: 'records', eventType: 'records.created',
    requiredFields: ['title'], transformCreate: ({ title }) => ({ title, status: 'draft' })
  }, {
    ...service, slug: 'records', policy: {
      fields: { title: 'string' }, readRoles: ['worker'], writeRoles: ['worker'], deleteRoles: ['worker'],
      initial: ['draft'], transitions: [{ from: 'draft', to: 'done', roles: ['worker'] }]
    }
  }));
  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.on('error', reject);
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const call = async (method, path, body, options = {}) => {
    const {
      tenant = tenantId, actor = actorId, role = policies[slug].writeRoles[0], key = randomUUID()
    } = options;
    const headers = { 'Content-Type': 'application/json', 'Idempotency-Key': key };
    if (role) {
      headers.Authorization = 'Bearer ' + signBearerToken({
        tenantId: tenant, actorId: actor, roles: [role]
      }, config.secret);
    }
    const route = path.startsWith('/api/') ? path : '/api/v2/prod/' + slug + path;
    const res = await fetch(origin + route, { method, headers, body: JSON.stringify(body) });
    const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
    return { data, status: res.status };
  };
  const close = async () => {
    await new Promise(resolve => server.close(resolve));
    await service.close();
    await database.destroy();
  };
  const projection = async id => {
    await projectPending(storage, service.vault);
    return database.get('prod::event::' + id);
  };
  return { call, tenantId, actorId, secret: config.secret, close, projection, storage };
};

module.exports = { mount };
