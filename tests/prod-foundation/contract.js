'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const { start, readConfiguration } = require('../../api/src/services/prod-foundation');
const { TenantResilienceControls } = require('../../api/src/services/prod-runtime');
const { ProdPostgresMigrationRunner } = require('../../api/src/repositories/prod-postgres-migration-runner');
const { projectPending, sweep } = require('../../api/src/repositories/prod-postgres-repository');
const { registerProdRoutes } = require('../../api/src/routes/prod/register-prod-routes');
const { signBearerToken, hashApiKey } = require('../../api/src/middleware/fail-closed-auth-guard');
const { makeApiKeyId } = require('../../api/src/repositories/prod-couchdb-repository');

const unique = () => crypto.randomUUID();
const base = '/api/v2/prod/forms';
const tenant = unique();
const actor = unique();
const policies = {
  forms: {
    fields: { title: 'string' }, readRoles: ['chw', 'supervisor'], writeRoles: ['chw'],
    initial: ['draft'], transitions: [{ from: 'draft', to: 'approved', roles: ['supervisor'] }],
    deleteRoles: ['supervisor'], alias: '/api/v2/rj_cht_core/forms'
  }
};

module.exports = (name, createDatabases) => describe(name, function() {
  this.timeout(30000);
  let service;
  let vault;
  let server;
  let dir;
  let config;
  let sql;
  let migration;
  let url;
  let cleanup;
  let settings;
  const chtAuth = {
    getUserCtx: ({ headers }) => {
      assert.deepEqual(Object.keys(headers), ['cookie']);
      return headers.cookie === 'AuthSession=valid' ? { name: actor } : null;
    },
    getUserSettings: () => settings
  };

  const bearer = (role, tenantId = tenant) => 'Bearer ' + signBearerToken({
    tenantId, actorId: actor, roles: [role]
  }, config.secret);

  const call = async (method, suffix = '', body = undefined, key = unique(), role = 'chw', other = {}) => {
    const headers = { 'Content-Type': 'application/json', 'Idempotency-Key': key, ...other };
    if (role) {
      headers.Authorization = bearer(role);
    }
    const res = await fetch(url + (suffix.startsWith('/api/') ? suffix : base + suffix), {
      method, headers, body: JSON.stringify(body)
    });
    const raw = await res.text();
    const data = res.headers.get('content-type')?.includes('json') ? JSON.parse(raw) : raw;
    return { status: res.status, data };
  };

  before(async () => {
    const databases = await createDatabases();
    const { database, connectionString, storage } = databases;
    cleanup = databases.cleanup;
    vault = database;
    config = readConfiguration({
      CHT_PROD_DATABASE_URL: connectionString,
      CHT_AUTH_SIGNING_SECRET: unique(),
      CHT_PROD_API_KEY_PEPPER: unique(),
      CHT_PROD_POLICIES: JSON.stringify(policies),
      CHT_PROD_KEYRING: JSON.stringify({ active: 'one', keys: { one: unique() } })
    });
    await vault.info();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cht-foundation-'));
    fs.copyFileSync(path.resolve('api/migrations/000_prod_foundation.sql'), path.join(dir, '000_prod_foundation.sql'));
    migration = path.join(dir, '001_r39_f00_forms.sql');
    fs.writeFileSync(migration, 'CREATE TABLE IF NOT EXISTS prod_r39_f00_forms (' +
      'tenant_id TEXT NOT NULL, id TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL,' +
      'payload JSONB NOT NULL, created_by TEXT NOT NULL, updated_at TIMESTAMPTZ DEFAULT now(),' +
      'deleted_at TIMESTAMPTZ, PRIMARY KEY (tenant_id,id))');
    const routerPath = require.resolve('../../api/src/routes/prod/create-feature-router');
    fs.writeFileSync(path.join(dir, 'forms.js'), [
      'const {createFeatureRouter} = require(' + JSON.stringify(routerPath) + ');',
      "const SPEC = {featureId:'R39-F00',collection:'forms',eventType:'form.created',requiredFields:['title'],",
      "transformCreate: ({title}) => ({title,status:'draft'})};",
      'module.exports = {SPEC,createRouter: deps => createFeatureRouter(SPEC,deps)};'
    ].join('\n'));
    service = await start(config, { vault }, chtAuth, dir, storage);
    sql = service.pool;
    const app = express();
    registerProdRoutes(app, { routesDir: dir, deps: service });
    await new Promise(resolve => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    url = 'http://127.0.0.1:' + server.address().port;
  });

  after(async () => {
    server?.close();
    await service?.close();
    await cleanup?.();
    if (vault) {
      await vault.destroy();
    }
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('runs actual migration filenames once, rejects drift and rolls back a broken migration', async () => {
    const client = await sql.connect();
    const previous = fs.readFileSync(migration);
    try {
      const runner = new ProdPostgresMigrationRunner(client, dir);
      assert.equal((await runner.runAll()).newlyApplied.length, 0);
      fs.appendFileSync(migration, '\n');
      await assert.rejects(runner.runAll(), /checksum/);
      fs.writeFileSync(migration, previous);
      fs.writeFileSync(path.join(dir, '002_r39_f00_broken.sql'),
        previous.toString().replace('_forms', '_broken') + '; SELECT 1/0');
      await assert.rejects(runner.runAll(), /division by zero/);
      const state = await client.query("SELECT to_regclass('prod_r39_f00_broken') AS name");
      assert.equal(state.rows[0].name, null);
    } finally {
      client.release();
    }
  });

  it('checks scopes, role-filtered navigation, API key revocation and spoofed identities', async () => {
    assert.equal((await call('GET', '', undefined, unique(), null, { 'x-actor-roles': 'admin' })).status, 401);
    assert.equal((await call('GET', '', undefined, unique(), 'chw', { 'x-tenant-id': unique() })).status, 403);
    assert.equal((await call('GET', '', undefined, unique(), 'guest')).status, 403);
    assert.equal((await call('POST', '', { title: 'unsafe', tenantId: unique() })).status, 400);
    const catalog = await call('GET', '/api/v2/prod/catalog');
    assert.equal(catalog.data.features[0].canCreate, true);
    assert.deepEqual(catalog.data.features[0].transitions, []);
    const raw = unique();
    const record = { _id: makeApiKeyId(await hashApiKey(raw, config.pepper)), tenantId: tenant, actorId: actor,
      type: 'prod_api_key', roles: ['chw'], revoked: false };
    const saved = await vault.put(record);
    const get = () => call('GET', '/metadata', undefined, unique(), null, { 'x-api-key': raw });
    assert.equal((await get()).status, 200);
    await vault.put({ ...record, _rev: saved.rev, revoked: true });
    assert.equal((await get()).status, 401);
  });

  it('requires a single active facility and a same-site request marker for cookie writes', async () => {
    const cookie = { cookie: 'AuthSession=valid', 'x-actor-id': 'someone' };
    const read = () => call('GET', '/metadata', undefined, unique(), null, cookie);
    const user = { name: actor, facility_id: [tenant], roles: ['chw'] };
    for (const invalid of [null, { ...user, inactive: true }, { ...user, name: unique() },
      { ...user, facility_id: [] }, { ...user, facility_id: [tenant, unique()] }]) {
      settings = invalid;
      assert.equal((await read()).status, 401);
    }
    settings = user;
    assert.equal((await read()).status, 200);
    const post = extras => call('POST', '', { title: 'synthetic' }, unique(), null, { ...cookie, ...extras });
    assert.equal((await post({})).status, 403);
    assert.equal((await post({ 'X-CHT-Request': '1', 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    assert.equal((await call('GET', '?tenantId=other')).status, 403);
    const raw = unique();
    await vault.put({ _id: makeApiKeyId(await hashApiKey(raw, config.pepper)), tenantId: tenant, actorId: actor,
      type: 'prod_api_key', roles: ['chw'], revoked: false, expiresAt: new Date(0).toISOString() });
    assert.equal((await call('GET', '', undefined, unique(), null, { 'x-api-key': raw })).status, 401);
  });

  it('serializes concurrent POST on aliases and verifies encrypted projection', async () => {
    const key = unique();
    const body = { resourceId: 'first', title: 'synthetic text' };
    const post = (_, i) => call('POST', i % 2 ? '' : policies.forms.alias, body, key);
    const batch = await Promise.all(Array.from({ length: 6 }, post));
    assert.ok(batch.every(x => x.status === 201));
    assert.equal(batch.filter(x => x.data.idempotentReplay).length, 5);
    const event = batch[0].data.cloudEvent;
    assert.equal(new Set(batch.map(x => x.data.cloudEvent.id)).size, 1);
    assert.equal((await call('POST', '', { ...body, title: 'another' }, key)).status, 409);
    const { rows } = await sql.query('SELECT * FROM prod_events WHERE tenant_id=$1', [tenant]);
    assert.equal(rows.length, 1);
    assert.ok(!JSON.stringify(rows).includes(body.title));
    await projectPending(sql, service.vault);
    await service.vault.project(rows[0]);
    const copy = await vault.get('prod::event::' + event.id);
    assert.deepEqual(copy.snapshot, rows[0].snapshot);
    await assert.rejects(service.vault.project({ ...rows[0], snapshot: {} }), /VAULT_CONFLICT/);
    assert.equal((await call('POST', '/verify-event', { cloudEvent: event })).status, 200);
    const outsider = { Authorization: bearer('chw', unique()) };
    assert.equal((await call('GET', '/first', undefined, unique(), null, outsider)).status, 404);
    assert.equal((await call('POST', '/verify-event', { cloudEvent: event }, unique(), null, outsider)).status, 400);
    const stream = await call('GET', '/stream?once=true');
    assert.ok(stream.data.includes(event.id));
  });

  it('uses locked state and versioned, idempotent PUT and DELETE without resurrection', async () => {
    const body = { expectedVersion: 1, status: 'approved' };
    assert.equal((await call('PUT', '/first', body)).status, 403);
    assert.equal((await call('PUT', '/first', { ...body, currentState: 'draft' })).status, 400);
    const asSupervisor = (method, data, key) => call(method, '/first', data, key, 'supervisor');
    const key = unique();
    const put = await asSupervisor('PUT', body, key);
    assert.equal(put.data.item.version, 2);
    assert.equal((await asSupervisor('PUT', body, key)).data.idempotentReplay, true);
    assert.equal((await asSupervisor('PUT', body)).status, 409);
    assert.equal((await asSupervisor('DELETE', {})).status, 400);
    assert.equal((await asSupervisor('DELETE', { expectedVersion: 1 })).status, 409);
    const remove = unique();
    assert.equal((await asSupervisor('DELETE', { expectedVersion: 2 }, remove)).data.deleted.version, 3);
    assert.equal((await asSupervisor('DELETE', { expectedVersion: 2 }, remove)).data.idempotentReplay, true);
    assert.equal((await call('GET', '/first')).status, 404);
    assert.equal((await call('POST', '', { title: 'reply', resourceId: 'first' })).status, 409);
    assert.equal((await call('GET', '/ledger')).data.count, 3);
  });

  it('rolls back a resource and reservation when the ledger fails, then allows safe retry', async () => {
    const input = { title: 'retry', resourceId: 'second' };
    const key = unique();
    try {
      await sql.query('ALTER TABLE prod_events ADD CONSTRAINT fixture_failure ' +
        "CHECK (event->'data'->>'resourceId' <> 'second') NOT VALID");
      const failed = await call('POST', '', input, key);
      assert.equal(failed.status, 503);
      assert.ok(!JSON.stringify(failed.data).includes('fixture_failure'));
      assert.equal((await call('GET', '/second')).status, 404);
    } finally {
      await sql.query('ALTER TABLE prod_events DROP CONSTRAINT IF EXISTS fixture_failure');
    }
    assert.equal((await call('POST', '', input, key)).status, 201);
    assert.equal((await call('POST', '', { title: 'next', resourceId: 'third' })).status, 201);
    const page = await call('GET', '?limit=1');
    assert.equal(page.data.nextCursor, 'second');
    assert.equal((await call('GET', '?limit=1&cursor=second')).data.items[0].resourceId, 'third');
    assert.equal((await call('GET', '?limit=999')).status, 400);
    const ledger = await call('GET', '/ledger?limit=1');
    assert.equal((await call('GET', '/ledger?cursor=' + ledger.data.nextCursor)).data.count, 4);
  });

  it('throttles repeated signature checks independently of tenant-wide operations', async () => {
    const principal = { Authorization: bearer('chw', unique()) };
    const verify = () => call('POST', '/verify-event', {}, unique(), null, principal);
    const batch = await Promise.all(Array.from({ length: 21 }, verify));
    assert.equal(batch.filter(result => result.status === 400).length, 20);
    assert.equal(batch.filter(result => result.status === 429).length, 1);
    assert.equal((await call('GET', '/metadata', undefined, unique(), null, principal)).status, 200);
  });

  it('shares request and breaker windows between instances and sweeps expired state', async () => {
    const first = new TenantResilienceControls(sql, { maxTokens: 1, maxFailures: 1 });
    const second = new TenantResilienceControls(sql, { maxTokens: 1, maxFailures: 1 });
    const scope = unique();
    await first.consumeRateToken(scope);
    await assert.rejects(second.consumeRateToken(scope), { status: 429 });
    await first.recordFailure(scope);
    await assert.rejects(second.assertCircuitClosed(scope), { status: 503 });
    await second.assertCircuitClosed(unique());
    await sql.query('UPDATE prod_windows SET expires_at=now() WHERE tenant_id=$1', [scope]);
    await sql.query('UPDATE prod_replays SET expires_at=now() WHERE tenant_id=$1', [tenant]);
    await sweep(sql);
    assert.equal((await sql.query('SELECT * FROM prod_replays WHERE tenant_id=$1', [tenant])).rowCount, 0);
    await second.consumeRateToken(scope);
    await second.assertCircuitClosed(scope);
  });
});
