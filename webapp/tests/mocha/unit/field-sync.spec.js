const { expect } = require('chai');
const sinon = require('sinon');
const rewire = require('rewire');
const PouchDB = require('pouchdb-core').plugin(require('pouchdb-adapter-memory'));
const { createHash } = require('node:crypto');
const sync = require('../../../src/js/bootstrapper/field-sync');
const utils = require('../../../src/js/bootstrapper/utils');
const formMedia = require('../../../src/js/bootstrapper/form-media');

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const ids = [{ id: 'private-record', rev: '1-a' }];
const key = 'a'.repeat(64);
const offer = {
  field_sync: {
    key, payload: {
      version: 1, documents: 1, sequence: hash(12), manifest: hash([['private-record', '1-a']]),
      unexpected: 'ignored',
    },
  },
  doc_ids_revs: ids, last_seq: 12,
};
const receipt = {
  version: 1, status: 'completed', id: 'b'.repeat(64), audit_checksum: 'c'.repeat(64),
  total_steps: 3, completed_steps: 3,
};
const queued = { ...receipt, status: 'queued', completed_steps: 0 };
const reply = (status, data) => ({ ok: status < 300, status, json: () => Promise.resolve(data) });

const firstBoot = () => {
  // Isolate the browser-only UI and Android counters without changing globals for other suites.
  const replication = rewire('../../../src/js/bootstrapper/initial-replication');
  replication.__set__({ setUiStatus: sinon.stub(), getDataUsage: sinon.stub() });
  sinon.stub(formMedia, 'syncMedia').resolves();
  sinon.stub(console, 'warn');
  return replication;
};

describe('Field sync on the device', () => {
  let db;
  let ticket;
  let request;
  let saved;

  beforeEach(async () => {
    saved = {};
    db = {
      get: sinon.stub().callsFake(id => {
        if (!saved[id]) {
          return Promise.reject(Object.assign(new Error('missing'), { status: 404 }));
        }
        return Promise.resolve(saved[id]);
      }),
      put: sinon.stub().callsFake(doc => {
        const rev = '0-' + db.put.callCount;
        saved[doc._id] = { ...doc, _rev: rev };
        return Promise.resolve({ rev });
      }),
      revsDiff: sinon.stub().resolves({}),
    };
    request = sinon.stub(global, 'fetch');
    ticket = await sync.verifyManifest(offer);
  });

  afterEach(() => sinon.restore());

  const localId = '_local/rj-field-sync-v1';
  const pull = () => sync.checkpoint(db, ticket, ids);

  it('leaves legacy pulls untouched and rejects forged counts, sequence and version', async () => {
    expect(await sync.verifyManifest({})).to.equal(undefined);
    await sync.checkpoint(db, undefined, ids);
    for (const change of [{ sequence: hash(1) }, { version: 2 }, { documents: 2 }, { manifest: hash([]) }]) {
      const field_sync = { key, payload: { ...offer.field_sync.payload, ...change } };
      await expect(sync.verifyManifest({ ...offer, field_sync })).to.be.rejectedWith('Invalid field sync manifest');
    }
    expect(db.put.called).to.equal(false);
  });

  it('keeps the local receipt pending on an outage, retries the same key and caches the signed result', async () => {
    request.onFirstCall().resolves(reply(503));
    request.onSecondCall().resolves(reply(202, queued));
    request.onThirdCall().resolves(reply(200, receipt));
    await pull();
    expect(saved[localId].status).to.equal('pending');
    await pull();
    expect(saved[localId]).to.include({ id: receipt.id, key, status: 'completed' });
    await pull();
    expect(request.callCount).to.equal(3);
    expect(db.revsDiff.callCount).to.equal(3);
    const [url, options] = request.firstCall.args;
    expect(request.thirdCall.args[0]).to.equal(url + '/' + receipt.id);
    expect(options.headers['Idempotency-Key']).to.equal(key);
    expect(request.secondCall.args[1].headers).to.deep.equal(options.headers);
    expect(options.body).not.to.include('private-record').and.not.to.include('unexpected');
    expect(JSON.stringify(saved)).not.to.include('private-record');
  });

  it('refuses missing or ambiguous revision pairs even if their digests match', async () => {
    for (const revisions of [[ids[0], ids[0]], [{ id: 'one' }], [{ id: '', rev: '1-a' }]]) {
      const manifest = hash(revisions.map(({ id, rev }) => [id, rev]));
      const payload = { ...offer.field_sync.payload, documents: revisions.length, manifest };
      const invalid = { ...offer, doc_ids_revs: revisions, field_sync: { key, payload } };
      await expect(sync.verifyManifest(invalid)).to.be.rejectedWith('Invalid field sync manifest');
    }
  });

  it('waits through in-progress responses without resubmitting a verified pull', async () => {
    request.onFirstCall().resolves(reply(202, queued));
    request.onSecondCall().resolves(reply(200, { ...queued, status: 'counts_match', completed_steps: 1 }));
    request.onThirdCall().resolves(reply(200, receipt));
    await pull();
    expect(saved[localId]).to.include({ status: 'completed', audit_checksum: receipt.audit_checksum });
    expect(request.getCalls().map(call => call.args[1].method || 'GET')).to.deep.equal(['POST', 'GET', 'GET']);
  });

  it('keeps the checkpoint pending when the server has not finished within the polling budget', async () => {
    request.onFirstCall().resolves(reply(202, queued));
    request.resolves(reply(200, queued));
    const start = performance.now();
    await pull();
    expect(performance.now() - start).to.be.lessThan(500);
    expect(saved[localId].status).to.equal('pending');
    expect(request.callCount).to.equal(4);
  });

  it('aborts a stalled confirmation within 500 ms and preserves verified work', async () => {
    sinon.stub(console, 'warn');
    request.callsFake((url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')));
    }));
    const start = performance.now();
    await pull();
    expect(performance.now() - start).to.be.lessThan(500);
    expect(request.firstCall.args[1].signal.aborted).to.equal(true);
    expect(saved[localId].status).to.equal('pending');
  });

  it('does not accept partial, malformed or mismatched status replies', async () => {
    for (const response of [reply(503), reply(200, { ...receipt, id: 'd'.repeat(64) }), reply(200, {})]) {
      request.onCall(request.callCount).resolves(reply(202, queued));
      request.onCall(request.callCount + 1).resolves(response);
      await pull();
      expect(saved[localId].status).to.equal('pending');
    }
    request.resolves(reply(200, { ...receipt, status: 'refresh_required' }));
    await pull();
    expect(saved[localId].status).to.equal('refresh_required');
  });

  it('rejects premature completion and malformed acknowledgements without caching them', async () => {
    for (const change of [{ completed_steps: 2 }, { total_steps: 2 }, { completed_steps: undefined }]) {
      request.resolves(reply(200, { ...receipt, ...change }));
      await pull();
      expect(saved[localId].status).to.equal('pending');
    }
    request.onCall(request.callCount).resolves(reply(202, { ...queued, version: 2 }));
    request.resolves(reply(200, receipt));
    await pull();
    expect(saved[localId].status).to.equal('pending');
  });

  it('reconfirms an incomplete local receipt and propagates a failed final write', async () => {
    saved[localId] = { key, status: 'completed', _rev: '0-1' };
    request.resolves(reply(200, receipt));
    db.put.onSecondCall().rejects(new Error('storage full'));
    await expect(pull()).to.be.rejectedWith('storage full');
    expect(saved[localId].status).to.equal('pending');
    await pull();
    expect(saved[localId].audit_checksum).to.equal(receipt.audit_checksum);
  });

  it('does not overwrite a newer tab, or ignore a real local storage failure', async () => {
    db.get.onFirstCall().rejects(new Error('database unavailable'));
    await expect(pull()).to.be.rejectedWith('database unavailable');
    db.put.onFirstCall().rejects({ status: 409 }).onSecondCall().rejects(new Error('full'));
    await pull();
    await expect(pull()).to.be.rejectedWith('full');
    expect(request.called).to.equal(false);
  });

  it('requires the pending revision and leaves a concurrent update untouched', async () => {
    db.put.onFirstCall().resolves({ ok: false });
    await expect(pull()).to.be.rejectedWith('Incomplete field sync checkpoint write');
    expect(request.called).to.equal(false);
    db.put.onThirdCall().rejects({ status: 409 });
    request.resolves(reply(200, receipt));
    await pull();
    expect(saved[localId].status).to.equal('pending');
    expect(db.put.callCount).to.equal(3);
  });

  it('checks writes, duplicate downloads and missing conflict revisions before confirming', async () => {
    const doc = { _id: ids[0].id, _rev: ids[0].rev };
    expect(() => sync.verifyBatch(ids, [])).to.throw('Incomplete');
    expect(() => sync.verifyBatch([...ids, ...ids], [doc, doc])).to.throw('Incomplete');
    expect(() => sync.verifyWrites([{ error: true }])).to.throw('Incomplete');
    db.revsDiff.resolves({ missing: ['1-a'] });
    await expect(pull()).to.be.rejectedWith('Missing local');
    expect(request.called).to.equal(false);
  });

  it('checks the exact deletion list and acknowledgements without expecting rows from replicated writes', () => {
    const batch = ['old', 'other'];
    const removed = ['old'];
    sync.verifyDeleteList(batch, removed);
    sync.verifyWrites([{ ok: true, id: 'old' }], removed);
    sync.verifyWrites([]);
    expect(() => sync.verifyDeleteList(batch, ['old', 'old'])).to.throw('Invalid field sync deletion list');
    expect(() => sync.verifyDeleteList(batch, ['new'])).to.throw('Invalid field sync deletion list');
    expect(() => sync.verifyWrites([], removed)).to.throw('Incomplete field sync write');
    expect(() => sync.verifyWrites([{ id: 'other', ok: true }], removed)).to.throw('Incomplete field sync write');
  });

  it('finishes first boot only after a successful retry of a partial download', async () => {
    const replication = firstBoot();
    const remote = { bulkGet: sinon.stub() };
    remote.bulkGet.onFirstCall().resolves({ results: [{ docs: [{ error: 'missing' }] }] });
    remote.bulkGet.resolves({ results: [{ docs: [{ ok: { _id: ids[0].id, _rev: ids[0].rev } }] }] });
    db.bulkDocs = sinon.stub().resolves([]);
    db.allDocs = sinon.stub().resolves({ rows: [] });
    db.replicate = { to: sinon.stub().resolves() };
    db.info = sinon.stub().resolves({ update_seq: 1 });
    sinon.stub(utils, 'fetchJSON').resolves(offer);
    request.resolves(reply(200, receipt));
    await expect(replication.replicate(remote, db)).to.be.rejectedWith('Incomplete field sync download');
    expect(saved['_local/initial-replication'].complete).not.to.equal(true);
    expect(db.replicate.to.called).to.equal(false);
    expect(request.called).to.equal(false);
    await replication.replicate(remote, db);
    expect(saved['_local/initial-replication'].complete).to.equal(true);
    expect(saved[localId].status).to.equal('completed');
  });

  it('resumes a second batch from PouchDB without downloading the first 100 revisions twice', async () => {
    const replication = firstBoot();
    const local = new PouchDB('field-sync-retry', { adapter: 'memory' });
    local.replicate = { to: sinon.stub().resolves() };
    const revisions = Array.from({ length: 101 }, (_, i) => ({ id: 'doc-' + i, rev: '1-a' }));
    const manifest = hash(revisions.map(({ id, rev }) => [id, rev]));
    const payload = { ...offer.field_sync.payload, documents: revisions.length, manifest };
    sinon.stub(utils, 'fetchJSON').resolves({ ...offer, doc_ids_revs: revisions, field_sync: { key, payload } });
    const remote = { bulkGet: sinon.stub().callsFake(({ docs }) => Promise.resolve({
      results: docs.map(({ id, rev }) => ({ docs: [{ ok: { _id: id, _rev: rev } }] })),
    })) };
    remote.bulkGet.onSecondCall().rejects(new Error('disconnected'));
    request.resolves(reply(200, receipt));
    try {
      await expect(replication.replicate(remote, local)).to.be.rejectedWith('disconnected');
      expect((await local.allDocs()).rows).to.have.length(100);
      expect((await local.get('_local/initial-replication')).complete).not.to.equal(true);
      expect(request.called).to.equal(false);
      await replication.replicate(remote, local);
      expect(remote.bulkGet.thirdCall.args[0].docs).to.deep.equal(revisions.slice(100));
      expect((await local.allDocs()).rows).to.have.length(101);
      expect((await local.get(localId)).status).to.equal('completed');
      expect(local.replicate.to.calledOnce).to.equal(true);
    } finally {
      await local.destroy();
    }
  });
});
