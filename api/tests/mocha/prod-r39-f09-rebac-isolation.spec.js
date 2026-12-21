'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mount } = require('../../../tests/prod-foundation/mounted-relationships');
const { SPEC } = require('../../src/routes/prod/rebac-isolation');
const policies = require('../../config/prod/rebac-isolation.json');

describe('rebac-isolation through the production router', function() {
  this.timeout(30000);
  let host;
  let call;
  const reviewer = { role: 'relationship_reviewer' };
  let id;
  let path;
  const { resolveGrant, authzed } = require('../../src/services/prod-relationships');
  const body = { subject: randomUUID(), relation: 'editor', objectType: 'records', objectId: '*' };
  const client = { role: 'worker', actor: body.subject, key: randomUUID() };
  const records = '/api/v2/prod/records';
  const entry = { resourceId: randomUUID(), title: 'sample' };

  before(async () => {
    host = await mount('rebac-isolation', policies);
    call = host.call;
    id = resolveGrant(body, host);
    path = '/' + id;
  });

  after(() => host?.close());

  it('rejects unauthenticated requests with 401 fail-closed', async () => {
    assert.equal((await call('GET', '', undefined, { role: null })).status, 401);
    assert.equal((await call('POST', '', body, reviewer)).status, 403);
    assert.equal((await call('GET', '/metadata', undefined, { role: 'outsider' })).status, 403);
    assert.equal((await call('POST', '', {})).status, 400);
    assert.equal((await call('POST', '', { ...body, tenantId: randomUUID() })).status, 400);
    assert.equal((await call('POST', '', body, { key: '' })).status, 400);
  });

  it('rejects unsupported roles, self assignment, spoofed tenants and unsafe authority origins', async () => {
    for (const change of [{ subject: host.actorId }, { targetTenantId: 'other' }]) {
      assert.equal((await call('POST', '', { ...body, ...change })).status, 403);
    }
    for (const change of [{ relation: 'root' }, { objectId: '..' }, { objectType: 'rebac-isolation' }]) {
      assert.equal((await call('POST', '', { ...body, ...change })).status, 400);
    }
    for (const origin of ['http://authority', 'https://user@example.com', 'https://example.com/path']) {
      assert.throws(() => authzed(origin, 'secret'), /INVALID_AUTHZED_CONFIGURATION/);
    }
    assert.equal((await call('GET', records, undefined, client)).status, 403);
    assert.equal((await call('POST', records, entry, client)).status, 403);
  });

  it('supports metadata, validation 400, CRUD, 409 lock, ledger, and CloudEvents', async () => {
    assert.equal((await call('GET', '/metadata')).data.featureId, SPEC.featureId);
    assert.equal((await call('GET', '/ledger')).data.count, 0);
    const key = randomUUID();
    const writes = await Promise.all([call('POST', '', body, { key }), call('POST', SPEC.aliasPath, body, { key })]);
    assert.deepEqual(writes.map(r => r.status), [201, 201]);
    assert.equal(writes.filter(w => w.data.idempotentReplay).length, 1);
    const { item, cloudEvent } = writes[0].data;
    assert.equal(item.status, 'active');
    assert.equal((await call('POST', '', body)).status, 409);
    assert.equal((await call('GET', '/ledger')).data.count, 1);
    assert.equal((await call('POST', '/verify-event', { cloudEvent })).data.valid, true);
    const copy = await host.projection(cloudEvent.id);
    assert.ok(copy.snapshot.ciphertext);
    assert.equal((await call('GET', path)).data.item.version, 1);
    assert.equal((await call('GET', path, undefined, { tenant: randomUUID() })).status, 404);
    assert.equal((await call('GET', '', undefined, { tenant: randomUUID() })).data.count, 0);
    assert.equal((await call('DELETE', path, { expectedVersion: 1 })).status, 403);
    assert.equal(item.resourceId, id);
    assert.equal(item.zedToken, undefined);
    assert.equal((await call('POST', records, entry, client)).status, 201);
    assert.equal((await call('GET', records, undefined, client)).data.count, 1);
    assert.equal((await call('GET', records, undefined, { ...client, tenant: randomUUID() })).status, 403);
    const uri = records + '/' + entry.resourceId;
    const denial = await call('DELETE', uri, { expectedVersion: 1 }, { ...client, key: randomUUID() });
    assert.equal(denial.status, 403);
    const update = { expectedVersion: 1, status: 'revoked' };
    assert.equal((await call('PUT', path, update)).status, 403);
    assert.equal((await call('PUT', path, update, reviewer)).data.item.version, 2);
    assert.equal((await call('PUT', path, update, reviewer)).status, 409);
    for (const suffix of ['', '/' + entry.resourceId, '/ledger', '/stream?once=true']) {
      assert.equal((await call('GET', records + suffix, undefined, client)).status, 403);
    }
    assert.equal((await call('POST', records, entry, client)).status, 403);
    const change = { expectedVersion: 1, status: 'done' };
    assert.equal((await call('PUT', uri, change, { ...client, key: randomUUID() })).status, 403);
    assert.equal((await call('DELETE', path, { expectedVersion: 2 }, reviewer)).status, 200);
    assert.equal((await call('GET', path)).status, 404);
    const ledger = (await call('GET', '/ledger')).data;
    assert.equal(ledger.count, 3);
    assert.equal(ledger.entries.at(-1).event.data.version, 3);
  });
  it('confines a record grant to a single resource and denies collection scans', async () => {
    const setup = { ...client, actor: randomUUID(), key: randomUUID() };
    const record = { ...entry, resourceId: randomUUID() };
    assert.equal((await call('POST', '', { ...body, subject: setup.actor })).status, 201);
    assert.equal((await call('POST', records, record, setup)).status, 201);
    const viewer = { ...client, actor: randomUUID(), key: randomUUID() };
    const grant = { ...body, subject: viewer.actor, relation: 'viewer', objectId: record.resourceId };
    assert.equal((await call('POST', '', grant)).status, 201);
    assert.equal((await call('GET', records + '/' + record.resourceId, undefined, viewer)).status, 200);
    assert.equal((await call('GET', records + '/' + randomUUID(), undefined, viewer)).status, 403);
    assert.equal((await call('GET', records, undefined, viewer)).status, 403);
    assert.equal((await call('GET', records + '/LEDGER', undefined, viewer)).status, 403);
    assert.equal((await call('POST', records, record, viewer)).status, 403);
  });
});
