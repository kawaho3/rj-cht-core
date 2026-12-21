'use strict';

const PouchDB = require('pouchdb-core').plugin(require('pouchdb-adapter-http'));
const { randomUUID: unique } = require('node:crypto');
const assert = require('node:assert/strict');
const express = require('express');
const { Client } = require('pg');
const couch = new URL(process.env.CHT_PROD_TEST_COUCH_URL);
const postgres = new URL(process.env.CHT_PROD_DATABASE_URL);
if (![couch, postgres].every(x => ['127.0.0.1', 'localhost'].includes(x.hostname)) ||
  couch.pathname !== '/' || couch.protocol !== 'http:' || couch.search || couch.hash ||
  !['postgres:', 'postgresql:'].includes(postgres.protocol) || postgres.search) {
  throw new Error('Use disposable loopback databases only');
}

const testDatabase = 'test-cht-' + unique();
process.env.COUCH_URL = couch.href + testDatabase;
const exercise = require('./contract');
const db = require('../../api/src/db');
const auth = require('../../api/src/auth');
const { createProdAuthComposition } = require('../../api/src/middleware/prod-auth-composition');

const createDatabases = async () => {
  const url = new URL(postgres);
  const database = new PouchDB(couch.href + 'test-vault-' + unique());
  // Keep DDL and failure injection away from any pre-existing application schema.
  const name = 'test_' + unique().replaceAll('-', '');
  const client = new Client({ connectionString: postgres.href });
  await client.connect();
  try {
    await client.query('CREATE SCHEMA ' + name);
  } catch (err) {
    await client.end();
    throw err;
  }
  url.searchParams.set('options', '-c search_path=' + name);
  const cleanup = async () => {
    try {
      await client.query('DROP SCHEMA ' + name + ' CASCADE');
    } finally {
      await client.end();
    }
  };
  return { database, connectionString: url.href, cleanup };
};

exercise('PostgreSQL and CouchDB lifecycle', createDatabases);
const { exerciseInstalled } = require('./installed-guidance');

describe('CHT session membership on a disposable CouchDB', function() {
  this.timeout(30000);

  it('resolves a real cookie and immediately denies access after membership changes', async () => {
    const tenant = unique();
    const name = 'synthetic-' + unique();
    const roles = ['chw', 'guidance_author'];
    const user = { _id: 'org.couchdb.user:' + name, name, type: 'user', roles,
      facility_id: [tenant], contact_id: unique(), password: unique() };
    const { guard } = createProdAuthComposition({ chtAuth: auth });
    const app = express();
    app.get('/scope', guard({ requiredRoles: ['chw'] }), (req, res) => res.json(req.principal));
    const server = await new Promise(resolve => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    const url = 'http://127.0.0.1:' + server.address().port + '/scope';
    assert.equal((await db.medic.info()).db_name, testDatabase);
    let created;
    try {
      created = await db.users.put(user);
      await db.medic.put({ _id: user._id, type: 'user-settings', name, roles, facility_id: [tenant] });
      const login = await fetch(couch.origin + '/_session', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, password: user.password })
      });
      assert.equal(login.status, 200);
      const cookie = login.headers.get('set-cookie').split(';')[0];
      const read = () => fetch(url, { headers: { cookie, 'x-actor-id': 'spoofed' } });
      const session = await read();
      assert.equal(session.status, 200);
      assert.deepEqual(await session.json(), {
        tenantId: tenant, actorId: name, roles, authMethod: 'couchdb-session'
      });
      await exerciseInstalled(createDatabases, auth, cookie, async () => {
        const account = await db.users.get(user._id);
        await db.users.put({ ...account, facility_id: [tenant, unique()] });
      });
      assert.equal((await read()).status, 401);
    } finally {
      server.close();
      if (created) {
        await db.users.remove(await db.users.get(user._id));
      }
      await db.medic.destroy();
    }
  });
});
