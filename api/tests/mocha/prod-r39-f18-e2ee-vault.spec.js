'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mount } = require('../../../tests/prod-foundation/mounted-feature');
const { SPEC } = require('../../src/routes/prod/e2ee-vault');
const policies = require('../../config/prod/e2ee-vault.json');

describe('e2ee-vault through the production router', function() {
  this.timeout(30000);
  let host;
  let call;
  const reviewer = { role: 'vault_supervisor' };
  const id = randomUUID();
  const path = '/' + id;
  const { createHash, randomBytes, webcrypto: { subtle } } = require('node:crypto');
  const hash = data => createHash('sha256').update(data).digest('hex');
  const b64 = bytes => Buffer.from(bytes).toString('base64');
  const message = 'Synthetic confidential note';
  const body = { resourceId: id };
  const aad = Buffer.from('R39-F18/v1/' + id);
  let wrappingKey;

  before(async () => {
    const raw = randomBytes(32);
    wrappingKey = await subtle.importKey('raw', raw, 'AES-KW', false, ['wrapKey', 'unwrapKey']);
    const key = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
    const iv = randomBytes(12);
    const params = { name: 'AES-GCM', iv, additionalData: aad };
    const sealed = Buffer.from(await subtle.encrypt(params, key, Buffer.from(message)));
    body.vaultKeyId = hash(raw);
    body.wrappedKey = b64(await subtle.wrapKey('raw', key, wrappingKey, 'AES-KW'));
    body.ciphertextB64 = b64(sealed.subarray(0, -16));
    body.envelopeTag = b64(sealed.subarray(-16));
    body.envelopeIv = b64(iv);
    body.commitmentSha256 = hash(body.ciphertextB64);
    raw.fill(0);
  });

  before(async () => {
    host = await mount('e2ee-vault', policies);
    call = host.call;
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

  it('rejects mismatched commitments, plaintext fields and noncanonical binary inputs', async () => {
    for (const change of [
      { commitmentSha256: 'a'.repeat(64) }, { commitmentSha256: body.commitmentSha256.toUpperCase() },
      { ciphertextB64: body.ciphertextB64 + ' ' }, { plaintext: message }, { envelopeTag: 'YWJj' },
      { envelopeIv: body.envelopeIv + '=' }, { wrappedKey: body.wrappedKey.slice(4) }, { vaultKeyId: 'bad' },
      { resourceId: undefined }
    ]) {
      assert.equal((await call('POST', '', { ...body, ...change })).status, 400);
    }
  });

  it('supports metadata, validation 400, CRUD, 409 lock, ledger, and CloudEvents', async () => {
    assert.equal((await call('GET', '/metadata')).data.featureId, SPEC.featureId);
    assert.equal((await call('GET', '/ledger')).data.count, 0);
    const key = randomUUID();
    const writes = await Promise.all([call('POST', '', body, { key }), call('POST', SPEC.aliasPath, body, { key })]);
    assert.deepEqual(writes.map(r => r.status), [201, 201]);
    assert.equal(writes.filter(w => w.data.idempotentReplay).length, 1);
    const { item, cloudEvent } = writes[0].data;
    assert.equal(item.status, 'sealed');
    assert.equal((await call('POST', '', body)).status, 409);
    assert.equal((await call('GET', '/ledger')).data.count, 1);
    assert.equal((await call('POST', '/verify-event', { cloudEvent })).data.valid, true);
    const copy = await host.projection(cloudEvent.id);
    assert.ok(copy.snapshot.ciphertext);
    assert.equal((await call('GET', path)).data.item.version, 1);
    assert.equal((await call('GET', path, undefined, { tenant: randomUUID() })).status, 404);
    assert.equal((await call('GET', '', undefined, { tenant: randomUUID() })).data.count, 0);
    assert.equal((await call('DELETE', path, { expectedVersion: 1 })).status, 403);
    const saved = (await call('GET', path)).data.item;
    assert.ok(!JSON.stringify([copy, item, cloudEvent]).includes(message));
    assert.ok(!JSON.stringify([copy, cloudEvent]).includes(body.ciphertextB64));
    const unwrap = Buffer.from(saved.wrappedKey, 'base64');
    const dataKey = await subtle.unwrapKey('raw', unwrap, wrappingKey, 'AES-KW', 'AES-GCM', false, ['decrypt']);
    const encrypted = Buffer.from(saved.ciphertextB64, 'base64');
    const tag = Buffer.from(saved.envelopeTag, 'base64');
    const params = { name: 'AES-GCM', iv: Buffer.from(saved.envelopeIv, 'base64'), additionalData: aad };
    const open = () => subtle.decrypt(params, dataKey, Buffer.concat([encrypted, tag]));
    assert.equal(Buffer.from(await open()).toString(), message);
    tag[0] = (tag[0] + 1) % 256;
    await assert.rejects(open(), { name: 'OperationError' });
    const update = { expectedVersion: 1, status: 'retired' };
    assert.equal((await call('PUT', path, update)).status, 403);
    assert.equal((await call('PUT', path, update, reviewer)).data.item.version, 2);
    assert.equal((await call('PUT', path, update, reviewer)).status, 409);
    assert.equal((await call('GET', path)).data.item.status, 'retired');
    assert.equal((await call('DELETE', path, { expectedVersion: 2 }, reviewer)).status, 200);
    assert.equal((await call('GET', path)).status, 404);
    const ledger = (await call('GET', '/ledger')).data;
    assert.equal(ledger.count, 3);
    assert.equal(ledger.entries.at(-1).event.data.version, 3);
  });
});
