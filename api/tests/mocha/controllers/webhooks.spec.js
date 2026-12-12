const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sinon = require('sinon');
const PouchDB = require('pouchdb').plugin(require('pouchdb-adapter-memory'));
const settings = require('@medic/settings');
const auth = require('../../../src/auth');
const db = require('../../../src/db');
const serverUtils = require('../../../src/server-utils');
const controller = require('../../../src/controllers/webhooks');

describe('Webhook administration', () => {
  const url = 'https://receiver.example/reports';
  const mapping = { id: 'doc._id', result: 'doc.fields.result' };
  const config = { form: 'visit', mapping, destination: { type: 'webhook', url } };
  let req;
  let res;
  let doc;

  beforeEach(() => {
    doc = {
      _id: 'settings', _rev: '3-abc',
      settings: { outbound: { other: { relevant_to: 'true' } }, transitions: { registration: true } }
    };
    req = { body: { name: 'visits', url, form: 'visit', mapping, enableOutbound: true } };
    res = { status: sinon.stub().returnsThis(), json: sinon.stub() };
    sinon.stub(auth, 'getUserCtx').resolves({ roles: ['_admin'] });
    sinon.stub(db.medic, 'get').resolves(doc);
    sinon.stub(db.medic, 'put').resolves();
    sinon.stub(db.sentinel, 'query').resolves({ rows: [] });
    sinon.stub(settings, 'getCredentials').resolves('test-secret');
    sinon.stub(settings, 'setCredentials').resolves();
    sinon.stub(serverUtils, 'error');
  });

  afterEach(() => sinon.restore());

  it('requires database administration before reading settings, credentials or delivery data', async () => {
    auth.getUserCtx.resolves({ roles: ['program_officer'] });
    await controller.list(req, res);
    await controller.create(req, res);
    assert.deepEqual(serverUtils.error.args.map(([err]) => err.code), [403, 403]);
    sinon.assert.notCalled(db.medic.get);
    sinon.assert.notCalled(db.medic.put);
    sinon.assert.notCalled(db.sentinel.query);
    sinon.assert.notCalled(settings.getCredentials);
  });

  it('preserves other destinations, transitions and the settings revision when adding a webhook', async () => {
    await controller.create(req, res);
    sinon.assert.calledOnceWithExactly(settings.getCredentials, 'webhook-visits');
    const approved = JSON.stringify([url, 'visit', Object.entries(mapping)]);
    sinon.assert.calledOnceWithExactly(settings.setCredentials, 'outbound-webhook-binding-visits', approved);
    sinon.assert.calledOnceWithExactly(db.medic.put, {
      _id: 'settings', _rev: '3-abc',
      settings: {
        outbound: { other: { relevant_to: 'true' }, visits: config },
        transitions: { registration: true, mark_for_outbound: true }
      }
    });
    sinon.assert.calledWith(res.status, 201);
    sinon.assert.calledOnceWithExactly(res.json, { ok: true });
    sinon.assert.notCalled(serverUtils.error);
  });

  it('does not activate a webhook if its protected approval cannot be saved', async () => {
    settings.setCredentials.rejects(new Error('private details'));
    await controller.create(req, res);
    sinon.assert.notCalled(db.medic.put);
    assert.equal(serverUtils.error.firstCall.args[0].message, 'Unable to store webhook approval');
  });

  it('rejects collisions, implicit activation, inline tokens, expressions and missing credentials', async () => {
    for (const overrides of [
      { name: 'other' }, { enableOutbound: false }, { token: 'inline' },
      { mapping: { result: { expr: 'doc.fields' } } }, { name: '__proto__' }
    ]) {
      await controller.create({ body: { ...req.body, ...overrides } }, res);
    }
    sinon.assert.notCalled(settings.getCredentials);
    settings.getCredentials.resolves(null);
    await controller.create(req, res);
    assert.deepEqual(serverUtils.error.args.map(([err]) => err.code), [409, 409, 400, 400, 400, 400]);
    sinon.assert.notCalled(db.medic.put);
  });

  it('reports queued and delivered counts from the real view, including a retry that succeeds', async () => {
    const store = new PouchDB('webhook-status', { adapter: 'memory' });
    const folder = path.resolve(__dirname, '../../../../ddocs/sentinel-db/sentinel/views/outbound_delivery_status');
    const read = file => fs.readFileSync(path.join(folder, file), 'utf8');
    const sent = timestamp => ({ type: 'outbound', name: 'visits', timestamp, hash: 'private' });
    const taskId = 'task:outbound:private';
    try {
      await store.put({
        _id: '_design/sentinel',
        views: { outbound_delivery_status: { map: read('map.js'), reduce: read('reduce') } }
      });
      await store.bulkDocs([
        { _id: taskId, type: 'task:outbound', doc_id: 'private', queue: ['other', 'visits'] },
        { _id: 'private-info', type: 'info', completed_tasks: [sent(10), sent(20), { type: 'unrelated' }] },
        { _id: 'other-info', type: 'info', completed_tasks: [{ ...sent(40), name: 'other' }] }
      ]);
      db.sentinel.query.callsFake((...args) => store.query(...args));
      doc.settings.outbound.visits = config;
      doc.settings.transitions.mark_for_outbound = true;
      const expected = { name: 'visits', form: 'visit', mapping, url, delivered: 2, lastDelivery: 20, queued: 1 };
      await controller.list(req, res);
      assert.deepEqual(res.json.lastCall.args[0], { enabled: true, destinations: [expected] });

      await store.put({ ...await store.get(taskId), queue: ['other'] });
      await store.put({ _id: 'new-info', type: 'info', completed_tasks: [sent(30)] });
      await controller.list(req, res);
      assert.deepEqual(res.json.lastCall.args[0].destinations, [
        { ...expected, delivered: 3, lastDelivery: 30, queued: 0 }
      ]);
      sinon.assert.notCalled(settings.getCredentials);
      sinon.assert.notCalled(serverUtils.error);
    } finally {
      await store.destroy();
    }
  });
});
