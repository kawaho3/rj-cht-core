'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mount } = require('../../../tests/prod-foundation/mounted-feature');
const { issue, verify } = require('../../src/services/prod-receipts');
const { SPEC } = require('../../src/routes/prod/offline-field-sync');
const policies = require('../../config/prod/offline-field-sync.json');

describe('offline-field-sync native receipt reconciliation', function() {
  this.timeout(20000);
  const id = 'a'.repeat(64);
  const checksum = 'b'.repeat(64);
  const receipt = { id, audit_checksum: checksum, status: 'completed' };
  let host;
  let call;
  let body;

  before(async () => {
    host = await mount(SPEC.slug, policies);
    call = host.call;
    body = { resourceId: checksum, receiptId: id, receiptProof: issue(host.secret, host, SPEC.featureId, receipt) };
  });

  after(() => host?.close());

  it('rejects unauthenticated requests with 401 fail-closed', async () => {
    assert.equal((await call('GET', '', undefined, { role: null })).status, 401);
    assert.equal((await call('POST', '', body, { role: 'supervisor' })).status, 403);
    assert.equal((await call('GET', '/metadata', undefined, { role: 'outsider' })).status, 403);
  });

  it('requires a terminal native job and an intact, current proof bound to the account and tenant', async () => {
    const proof = issue(host.secret, host, SPEC.featureId, receipt, 1700000000000);
    const check = now => verify(host.secret, host, SPEC.featureId, { ...body, receiptProof: proof }, now);
    assert.equal(check(1700000300000).auditChecksum, checksum);
    assert.throws(() => check(1700000300001), /UNVERIFIED_RECEIPT/);
    assert.throws(() => check(1699999999999), /UNVERIFIED_RECEIPT/);
    assert.equal(issue(host.secret, host, SPEC.featureId, { ...receipt, status: 'queued' }), null);
    assert.equal((await call('POST', '', body, { tenant: randomUUID() })).status, 403);
    assert.equal((await call('POST', '', body, { actor: randomUUID() })).status, 403);
    assert.equal((await call('POST', '', { ...body, receiptId: 'f'.repeat(64) })).status, 403);
    assert.equal((await call('POST', '', { ...body, resourceId: 'other' })).status, 403);
    assert.equal((await call('GET', '/ledger')).data.count, 0);
  });

  it('supports metadata, validation 400, CRUD, 409 lock, ledger, and CloudEvents', async () => {
    assert.equal((await call('GET', '/metadata')).data.featureId, SPEC.featureId);
    assert.equal((await call('POST', '', {})).status, 400);
    assert.equal((await call('POST', '', { ...body, clientEncrypted: true })).status, 400);
    assert.equal((await call('POST', '', { ...body, receiptProof: 'forged' })).status, 400);
    const key = randomUUID();
    const writes = await Promise.all([call('POST', '', body, { key }), call('POST', SPEC.aliasPath, body, { key })]);
    assert.deepEqual(writes.map(r => r.status), [201, 201]);
    assert.equal(writes.filter(w => w.data.idempotentReplay).length, 1);
    const { item, cloudEvent } = writes[0].data;
    assert.equal(item.status, 'verified');
    assert.equal(item.receiptId, id);
    assert.equal(item.auditChecksum, checksum);
    assert.equal(item.receiptProof, undefined);
    assert.equal((await call('POST', '', body)).status, 409);
    assert.equal((await call('GET', '/ledger')).data.count, 1);
    assert.equal((await call('POST', '/verify-event', { cloudEvent })).data.valid, true);
    const copy = await host.projection(cloudEvent.id);
    assert.ok(copy.snapshot.ciphertext);
    assert.equal(JSON.stringify(copy).includes(id), false);
    const path = '/' + checksum;
    assert.equal((await call('GET', path)).data.item.version, 1);
    assert.equal((await call('GET', path, undefined, { tenant: randomUUID() })).status, 404);
    const supervisor = { role: 'supervisor' };
    const update = { expectedVersion: 1, status: 'reviewed' };
    assert.equal((await call('PUT', path, update)).status, 403);
    assert.equal((await call('PUT', path, update, supervisor)).data.item.version, 2);
    assert.equal((await call('PUT', path, update, supervisor)).status, 409);
    assert.equal((await call('DELETE', path, { expectedVersion: 2 }, supervisor)).status, 200);
    assert.equal((await call('GET', path)).status, 404);
    assert.equal((await call('GET', '/ledger')).data.count, 3);
    assert.equal((await call('GET', '/')).data.count, 0);
  });
});
