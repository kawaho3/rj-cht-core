'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mount } = require('../../../tests/prod-foundation/mounted-feature');
const { SPEC } = require('../../src/routes/prod/voice-guidance');
const policies = require('../../config/prod/voice-guidance.json');

describe('voice-guidance through the production router', function() {
  this.timeout(30000);
  let host;
  let call;
  const reviewer = { role: 'guidance_reviewer' };
  const id = randomUUID();
  const path = '/' + id;
  const body = {
    resourceId: id, patientId: randomUUID(), languageCode: 'en-IN', guidanceScript: 'Review the sample', consent: true
  };
  const player = { role: 'guidance_player' };
  const play = path + '/playback';

  before(async () => {
    host = await mount('voice-guidance', policies);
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

  it('requires fresh affirmative consent, plain bounded text and an installed locale', async () => {
    assert.equal((await call('POST', '', { ...body, consent: false })).status, 403);
    for (const change of [{ guidanceScript: '<speak>' }, { languageCode: 'xx-YZ' }, { patientId: '..' },
      { guidanceScript: 'x'.repeat(1025) }, { consent: 'yes' }]) {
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
    assert.equal(item.status, 'draft');
    assert.equal((await call('POST', '', body)).status, 409);
    assert.equal((await call('GET', '/ledger')).data.count, 1);
    assert.equal((await call('POST', '/verify-event', { cloudEvent })).data.valid, true);
    const copy = await host.projection(cloudEvent.id);
    assert.ok(copy.snapshot.ciphertext);
    assert.equal((await call('GET', path)).data.item.version, 1);
    assert.equal((await call('GET', path, undefined, { tenant: randomUUID() })).status, 404);
    assert.equal((await call('GET', '', undefined, { tenant: randomUUID() })).data.count, 0);
    assert.equal((await call('DELETE', path, { expectedVersion: 1 })).status, 403);
    assert.equal(JSON.stringify([copy, item, cloudEvent]).includes(body.guidanceScript), false);
    assert.equal((await call('GET', play, undefined, player)).status, 403);
    assert.equal((await call('GET', play, undefined, reviewer)).data.review, true);
    const update = { expectedVersion: 1, status: 'qa_approved' };
    assert.equal((await call('PUT', path, update)).status, 403);
    assert.equal((await call('PUT', path, update, reviewer)).data.item.version, 2);
    assert.equal((await call('PUT', path, update, reviewer)).status, 409);
    assert.equal((await call('GET', play, undefined, player)).data.text, body.guidanceScript);
    assert.equal((await call('GET', play, undefined, { ...player, tenant: randomUUID() })).status, 404);
    assert.equal((await call('PUT', path, { expectedVersion: 2, status: 'revoked' })).status, 200);
    assert.equal((await call('GET', play, undefined, player)).status, 403);
    assert.equal((await call('GET', play, undefined, reviewer)).status, 403);
    assert.equal((await call('DELETE', path, { expectedVersion: 3 }, reviewer)).status, 200);
    assert.equal((await call('GET', path)).status, 404);
    const ledger = (await call('GET', '/ledger')).data;
    assert.equal(ledger.count, 4);
    assert.equal(ledger.entries.at(-1).event.data.version, 4);
  });
});
