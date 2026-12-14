const { expect } = require('chai');
const sinon = require('sinon');
const { createHash } = require('node:crypto');
const sync = require('../../../src/js/bootstrapper/field-sync');
const replication = require('../../../src/js/bootstrapper/initial-replication');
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
const receipt = { version: 1, status: 'completed', id: 'b'.repeat(64), audit_checksum: 'c'.repeat(64) };
const reply = (status, data) => ({ ok: status < 300, status, json: () => Promise.resolve(data) });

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
    request.onSecondCall().resolves(reply(202, { id: receipt.id }));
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
      request.onCall(request.callCount).resolves(reply(202, receipt));
      request.onCall(request.callCount + 1).resolves(response);
      await pull();
      expect(saved[localId].status).to.equal('pending');
    }
    request.resolves(reply(200, { ...receipt, status: 'refresh_required' }));
    await pull();
    expect(saved[localId].status).to.equal('refresh_required');
  });

  it('does not overwrite a newer tab, or ignore a real local storage failure', async () => {
    db.get.onFirstCall().rejects(new Error('database unavailable'));
    await expect(pull()).to.be.rejectedWith('database unavailable');
    db.put.onFirstCall().rejects({ status: 409 }).onSecondCall().rejects(new Error('full'));
    await pull();
    await expect(pull()).to.be.rejectedWith('full');
    expect(request.called).to.equal(false);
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

  it('finishes first boot only after a successful retry of a partial download', async () => {
    const remote = { bulkGet: sinon.stub() };
    remote.bulkGet.onFirstCall().resolves({ results: [{ docs: [{ error: 'missing' }] }] });
    remote.bulkGet.resolves({ results: [{ docs: [{ ok: { _id: ids[0].id, _rev: ids[0].rev } }] }] });
    db.bulkDocs = sinon.stub().resolves([]);
    db.allDocs = sinon.stub().resolves({ rows: [] });
    db.replicate = { to: sinon.stub().resolves() };
    db.info = sinon.stub().resolves({ update_seq: 1 });
    sinon.stub(utils, 'fetchJSON').resolves(offer);
    sinon.stub(formMedia, 'syncMedia').resolves();
    sinon.stub(console, 'warn');
    request.resolves(reply(200, receipt));
    await expect(replication.replicate(remote, db)).to.be.rejectedWith('Incomplete field sync download');
    expect(saved['_local/initial-replication'].complete).not.to.equal(true);
    expect(request.called).to.equal(false);
    await replication.replicate(remote, db);
    expect(saved['_local/initial-replication'].complete).to.equal(true);
    expect(saved[localId].status).to.equal('completed');
  });
});
