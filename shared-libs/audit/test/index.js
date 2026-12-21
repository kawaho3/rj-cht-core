const PouchDB = require('pouchdb-core').plugin(require('pouchdb-adapter-memory'));
const chai = require('chai');
const expect = chai.expect;
const sinon = require('sinon');
const rewire = require('rewire');

const environment = require('@medic/environment');
const { DOC_IDS } = require('@medic/constants');

let lib;

describe('Audit', () => {
  let db;
  let clock;

  beforeEach(() => {
    clock = sinon.useFakeTimers(1000);
    sinon.stub(environment, 'db').get(() => 'medic');
    sinon.stub(environment, 'username').get(() => 'admin');
    sinon.stub(environment, 'getService').returns('api');

    lib = rewire('../src/index');
    db = {
      allDocs: sinon.stub().resolves({ rows: [] }),
      bulkDocs: sinon.stub().callsFake(docs => Promise.resolve(docs.map(doc => ({
        id: doc._id, ok: true, rev: '2-new'
      })))),
    };
    lib.__set__('db', db);
  });

  afterEach(() => {
    sinon.restore();
    clock.restore();
  });

  const getResponse = (ok, json, streamed, body) => {
    const response = {
      ok,
      json: sinon.stub().resolves(body),
      streamed,
      body: streamed ? null : body,
      headers: {
        get: sinon.stub().withArgs('content-type').returns(json ? 'application/json' : 'text/plain')
      }
    };
    response.clone = sinon.stub().returns(response);

    return response;
  };

  describe('fetchCallback', () => {
    const record = (rows, requestId = 'request') => lib.fetchCallback('http://localhost/medic/_bulk_docs',
      { method: 'POST', body: {} },
      getResponse(true, true, false, rows),
      { requestId });

    it('reloads only the conflicted row and preserves a concurrent writer and the original metadata', async () => {
      const other = { rev: '1-old', user: 'other' };
      db.allDocs.onFirstCall().resolves({ rows: [{}, {}] });
      db.allDocs.onSecondCall().resolves({ rows: [{ doc: { _id: 'b', _rev: '1-b', history: [other] } }] });
      db.bulkDocs.onFirstCall().resolves([
        { id: 'a', ok: true, rev: '1-a' }, { id: 'b', error: 'conflict', status: 409 },
      ]);
      await record([{ ok: true, id: 'a', rev: '1-a' }, { ok: true, id: 'b', rev: '2-b' }]);
      expect(db.allDocs.secondCall.args[0].keys).to.deep.equal(['b']);
      expect(db.bulkDocs.callCount).to.equal(2);
      const retry = db.bulkDocs.secondCall.args[0];
      expect(retry).to.have.lengthOf(1);
      expect(retry[0]._rev).to.equal('1-b');
      expect(retry[0].history).to.deep.equal([other, db.bulkDocs.firstCall.args[0][1].history[0]]);
    });

    it('serializes overlapping updates through multiple rotations without losing or repeating a revision', async () => {
      const saved = new Map();
      db.allDocs.callsFake(({ keys }) => Promise.resolve({
        rows: keys.map(id => ({ doc: structuredClone(saved.get(id)) }))
      }));
      db.bulkDocs.callsFake(docs => Promise.resolve(docs.map(doc => {
        if (saved.get(doc._id)?._rev !== doc._rev) {
          return { id: doc._id, error: 'conflict' };
        }
        const rev = String(Number(doc._rev || 0) + 1);
        saved.set(doc._id, structuredClone({ ...doc, _rev: rev }));
        return { ok: true, id: doc._id, rev };
      })));
      const revisions = Array.from({ length: 27 }, (_, i) => String(i + 1) + '-test');
      await Promise.all(revisions.map(rev => record([{ ok: true, id: 'a', rev }], rev)));
      const pages = ['a:10-test', 'a:20-test', 'a'].map(id => saved.get(id)?.history);
      expect(pages.map(page => page?.length)).to.deep.equal([10, 10, 7]);
      expect(pages.flat().map(entry => entry.rev)).to.deep.equal(revisions);
      expect(pages.flat().map(entry => entry.request_id)).to.deep.equal(revisions);
    });

    it('preserves all the revisions of one replicated document in a single bulk request', async () => {
      const docs = Array.from({ length: 27 }, (_, i) => ({ _id: 'a', _rev: '2-' + i }));
      const stored = new Map();
      db.allDocs.callsFake(({ keys }) => Promise.resolve({ rows: keys.map(key => ({ key, doc: stored.get(key) })) }));
      db.bulkDocs.callsFake(batch => Promise.resolve(batch.map(doc => {
        const rev = db.bulkDocs.callCount + '-stored';
        stored.set(doc._id, JSON.parse(JSON.stringify({ ...doc, _rev: rev })));
        return { ok: true, id: doc._id, rev };
      })));
      const request = { originalUrl: '/medic/_bulk_docs', method: 'POST', body: { new_edits: false, docs } };
      await lib.expressCallback(request, [], { requestId: 'batch' });
      expect(db.allDocs.firstCall.args[0].keys).to.deep.equal(['a']);
      const writes = db.bulkDocs.args.flatMap(([batch]) => batch);
      expect(writes.map(doc => doc._id)).to.deep.equal(['a', 'a:2-9', 'a', 'a:2-19', 'a']);
      const pages = ['a:2-9', 'a:2-19', 'a'].map(id => stored.get(id).history);
      expect(pages.map(page => page.length)).to.deep.equal([10, 10, 7]);
      expect(pages.flat().map(item => item.rev)).to.deep.equal(docs.map(doc => doc._rev));
    });

    it('never archives uncommitted entries when a competing writer fills the last slot', async () => {
      const history = Array.from({ length: 9 }, (_, i) => ({ rev: i + '-prior' }));
      const other = history.concat({ rev: '10-other' });
      db.allDocs.onFirstCall().resolves({ rows: [{ doc: { _id: 'a', _rev: '9-old', history } }] });
      db.allDocs.onSecondCall().resolves({ rows: [{ doc: { _id: 'a', _rev: '10-new', history: other } }] });
      db.bulkDocs.onFirstCall().resolves([{ error: 'conflict', status: 409 }]);
      await record(['11-a', '12-a'].map(rev => ({ id: 'a', ok: true, rev })));
      const docs = db.bulkDocs.args.flatMap(([batch]) => batch);
      expect(docs.map(doc => doc._id)).to.deep.equal(['a', 'a:10-other', 'a']);
      expect(docs[1].history).to.deep.equal(other);
      expect(docs[2].history.map(event => event.rev)).to.deep.equal(['11-a', '12-a']);
    });

    it('refuses incomplete, denied or misordered reads before writing', async () => {
      sinon.stub(require('@medic/logger'), 'error');
      for (const rows of [[], [{ error: 'forbidden' }], [{ key: 'b' }], [{ doc: { _id: 'b' } }]]) {
        db.allDocs.resolves({ rows });
        await expect(record([{ id: 'a', ok: true, rev: '1-new' }])).to.be.rejectedWith('Unconfirmed audit read');
      }
      expect(db.bulkDocs.callCount).to.equal(0);
    });

    it('excludes denied replication rows without losing accepted documents or sibling revisions', async () => {
      const docs = [{ _id: 'a', _rev: '1-denied' }, { _id: 'b', _rev: '2-yes' },
        { _id: 'b', _rev: '2-denied' }, { _id: 'c', _rev: '1-yes' }];
      const errors = [{ id: 'a', error: 'forbidden' }, { id: 'b', rev: '2-denied', error: 'forbidden' }];
      db.allDocs.callsFake(({ keys }) => Promise.resolve({ rows: keys.map(key => ({ key })) }));
      const request = { originalUrl: '/medic/_bulk_docs', method: 'POST', body: { new_edits: false, docs } };
      await lib.expressCallback(request, errors, { requestId: 'partial' });
      expect(db.bulkDocs.callCount).to.equal(1);
      expect(db.bulkDocs.firstCall.args[0].map(doc => [doc._id, doc.history[0].rev]))
        .to.deep.equal([['b', '2-yes'], ['c', '1-yes']]);
    });

    it('bounds retries and reports incomplete writes without blocking later requests', async () => {
      const log = sinon.stub(require('@medic/logger'), 'error');
      const save = () => record([{ ok: true, id: 'private', rev: '1-new' }]);
      db.allDocs.resolves({ rows: [{}] });
      db.bulkDocs.resolves([{ error: 'conflict', status: 409 }]);
      await expect(save()).to.be.rejectedWith('Audit write conflict');
      expect(db.bulkDocs.callCount).to.equal(4);
      for (const response of [[], [{ error: 'forbidden' }], [{ ok: true, id: 'wrong', rev: '2-new' }]]) {
        db.bulkDocs.resolves(response);
        await expect(save()).to.be.rejectedWith('Unconfirmed audit write');
      }
      db.bulkDocs.resolves([{ ok: true, id: 'private', rev: '3-new' }]);
      await save();
      expect(log.callCount).to.equal(4);
      expect(JSON.stringify(log.args)).not.to.include('private');
    });

    it('accepts an identical archive created by another writer and refuses a mismatched page', async () => {
      const history = Array.from({ length: 10 }, (_, i) => ({ rev: String(i + 1) + '-doc' }));
      const active = { _id: 'a', _rev: '10-db', history };
      const log = sinon.stub(require('@medic/logger'), 'error');
      for (const page of [history.slice(1), history]) {
        db.allDocs.resetHistory();
        db.bulkDocs.resetHistory();
        db.allDocs.onFirstCall().resolves({ rows: [{ doc: active }] });
        db.allDocs.onSecondCall().resolves({ rows: [{ doc: { history: structuredClone(page) } }] });
        db.bulkDocs.onFirstCall().resolves([{ error: 'conflict' }]);
        const result = record([{ ok: true, id: 'a', rev: '11-doc' }]);
        if (page.length === 10) {
          await result;
          expect(db.bulkDocs.secondCall.args[0][0].history[0].rev).to.equal('11-doc');
        } else {
          await expect(result).to.be.rejectedWith('Audit history mismatch');
          expect(db.bulkDocs.callCount).to.equal(1);
        }
        expect(db.allDocs.secondCall.args[0].keys).to.deep.equal(['a:10-doc']);
        expect(active.history).to.have.lengthOf(10);
      }
      expect(log.callCount).to.equal(1);
    });

    it('should skip invalid requests', async () => {
      const response = getResponse(false, true, false, { ok: false, error: 'not_found' });
      await lib.fetchCallback('http://localhost/medic/_bulk_docs', { method: 'GET' }, response, {});

      expect(db.allDocs.callCount).to.equal(0);
      expect(db.bulkDocs.callCount).to.equal(0);
    });

    it('should skip non-json responses', async () => {
      const response = getResponse(true, false, false, 'text');
      await lib.fetchCallback('http://localhost/medic/_bulk_docs', { method: 'GET' }, response, {});

      expect(db.allDocs.callCount).to.equal(0);
      expect(db.bulkDocs.callCount).to.equal(0);
    });

    it('should skip non-write requests', async () => {
      const response = getResponse(true, true, false, { ok: true, id: 'a', rev: '1-a' });
      await lib.fetchCallback('http://localhost/medic/_all_docs', { method: 'GET' }, response, {});
      await lib.fetchCallback('http://localhost/medic/_all_docs', { method: 'POST' }, response, {});
      await lib.fetchCallback('http://localhost/medic/doc', { method: 'GET' }, response, {});
      await lib.fetchCallback('http://localhost/medic/_bulk_get', { method: 'POST' }, response, {});

      expect(db.allDocs.callCount).to.equal(0);
      expect(db.bulkDocs.callCount).to.equal(0);
    });

    it('should record audit on db-doc POST', async () => {
      const response = getResponse(true, true, false, { ok: true, id: 'doc', rev: '1-a' });
      db.allDocs.resolves({ rows: [{ key: 'doc', error: 'not_found' }] });

      await lib.fetchCallback('http://localhost/medic/', { method: 'POST' }, response, { user: 'user', requestId: '123' });

      expect(db.allDocs.callCount).to.equal(1);
      expect(db.allDocs.args[0]).to.deep.equal([{ keys: ['doc'], include_docs: true }]);
      expect(db.bulkDocs.callCount).to.equal(1);
      expect(db.bulkDocs.args[0]).to.deep.equal([[{
        _id: 'doc',
        _rev: undefined,
        history: [{
          rev: '1-a',
          user: 'user',
          request_id: '123',
          date: new Date(),
          service: 'api',
        }]
      }]]);
    });

    it('should record audit on db-doc PUT', async () => {
      const response = getResponse(true, true, false, { ok: true, id: 'doc', rev: '1-a' });
      db.allDocs.resolves({ rows: [{ key: 'doc', error: 'not_found' }] });

      await lib.fetchCallback('http://localhost/medic/doc', { method: 'PUT' }, response, { user: 'user', requestId: '123' });

      expect(db.allDocs.callCount).to.equal(1);
      expect(db.allDocs.args[0]).to.deep.equal([{ keys: ['doc'], include_docs: true }]);
      expect(db.bulkDocs.callCount).to.equal(1);
      expect(db.bulkDocs.args[0]).to.deep.equal([[{
        _id: 'doc',
        _rev: undefined,
        history: [{
          rev: '1-a',
          user: 'user',
          request_id: '123',
          date: new Date(),
          service: 'api',
        }]
      }]]);
    });

    it('should record audit on _bulk_docs', async () => {
      const response = getResponse(true, true, false, [{ ok: true, id: 'doc', rev: '1-a' }]);
      db.allDocs.resolves({ rows: [{ key: 'doc', error: 'not_found' }] });

      const body = { docs: [{ _id: 'doc', _rev: '1-a' }], new_edits: true };
      await lib.fetchCallback('http://localhost/medic/_bulk_docs', { method: 'POST', body }, response, { user: 'user', requestId: '456' });

      expect(db.allDocs.callCount).to.equal(1);
      expect(db.allDocs.args[0]).to.deep.equal([{ keys: ['doc'], include_docs: true }]);
      expect(db.bulkDocs.callCount).to.equal(1);
      expect(db.bulkDocs.args[0]).to.deep.equal([[{
        _id: 'doc',
        _rev: undefined,
        history: [{
          rev: '1-a',
          user: 'user',
          request_id: '456',
          date: new Date(),
          service: 'api',
        }]
      }]]);
    });

    it('should record audit on _bulk_docs with new_edits', async () => {
      const response = getResponse(true, true, false, [{ ok: true, id: 'doc', rev: '1-a' }]);
      db.allDocs.resolves({ rows: [{ key: 'doc', error: 'not_found' }] });

      const body = JSON.stringify({ docs: [{ _id: 'doc', _rev: '1-a' }], new_edits: false });

      await lib.fetchCallback('http://localhost/medic/_bulk_docs', { method: 'POST', body }, response, { user: 'user', requestId: '456' });

      expect(db.allDocs.callCount).to.equal(1);
      expect(db.allDocs.args[0]).to.deep.equal([{ keys: ['doc'], include_docs: true }]);
      expect(db.bulkDocs.callCount).to.equal(1);
      expect(db.bulkDocs.args[0]).to.deep.equal([[{
        _id: 'doc',
        _rev: undefined,
        history: [{
          rev: '1-a',
          user: 'user',
          request_id: '456',
          date: new Date(),
          service: 'api',
        }]
      }]]);
    });

    it('should handle streamed bodies', async () => {
      const response = getResponse(true, true, true, [{ ok: true, id: 'doc', rev: '1-a' }]);
      db.allDocs.resolves({ rows: [{ key: 'doc', error: 'not_found' }] });

      const body = JSON.stringify({ docs: [{ _id: 'doc', _rev: '1-a' }], new_edits: false });

      await lib.fetchCallback('http://localhost/medic/_bulk_docs', { method: 'POST', body }, response, { user: 'user', requestId: '456' });

      expect(db.allDocs.callCount).to.equal(1);
      expect(db.allDocs.args[0]).to.deep.equal([{ keys: ['doc'], include_docs: true }]);
      expect(db.bulkDocs.callCount).to.equal(1);
      expect(db.bulkDocs.args[0]).to.deep.equal([[{
        _id: 'doc',
        _rev: undefined,
        history: [{
          rev: '1-a',
          user: 'user',
          request_id: '456',
          date: new Date(),
          service: 'api',
        }]
      }]]);
    });
  });

  describe('expressCallback', () => {
    const getRequest = (url, method, body) => {
      return {
        originalUrl: url,
        method,
        body,
      };
    };

    it('should skip non-write requests', async () => {
      await lib.expressCallback(getRequest('/medic/_bulk_docs', 'GET'), {}, {});
      await lib.expressCallback(getRequest('/medic/_all_docs', 'GET'), {}, {});
      await lib.expressCallback(getRequest('/medic/_all_docs', 'POST'), {}, {});
      await lib.expressCallback(getRequest('/medic', 'GET'), {}, {});
      await lib.expressCallback(getRequest('/medic/test', 'GET'), { ok: true, id: 'a', rev: '2-a' }, {});

      expect(db.allDocs.callCount).to.equal(0);
      expect(db.bulkDocs.callCount).to.equal(0);
    });

    it('should record audit on db-doc POST', async () => {
      const request = getRequest('/medic/', 'POST', { _id: 'doc', _rev: '1-a' });
      db.allDocs.resolves({ rows: [{ key: 'doc', error: 'not_found' }] });

      await lib.expressCallback(request, { ok: true, id: 'doc', rev: '1-a' }, { user: 'user', requestId: '123' });

      expect(db.allDocs.callCount).to.equal(1);
      expect(db.allDocs.args[0]).to.deep.equal([{ keys: ['doc'], include_docs: true }]);
      expect(db.bulkDocs.callCount).to.equal(1);
      expect(db.bulkDocs.args[0]).to.deep.equal([[{
        _id: 'doc',
        _rev: undefined,
        history: [{
          rev: '1-a',
          user: 'user',
          request_id: '123',
          date: new Date(),
          service: 'api',
        }]
      }]]);
    });

    it('should record audit on db-doc PUT', async () => {
      const request = getRequest('/medic/doc', 'PUT', { _id: 'doc', _rev: '1-a' });
      db.allDocs.resolves({ rows: [{ key: 'doc', error: 'not_found' }] });

      await lib.expressCallback(request, { ok: true, id: 'doc', rev: '2-a' }, { user: 'user', requestId: '1234' });

      expect(db.allDocs.callCount).to.equal(1);
      expect(db.allDocs.args[0]).to.deep.equal([{ keys: ['doc'], include_docs: true }]);
      expect(db.bulkDocs.callCount).to.equal(1);
      expect(db.bulkDocs.args[0]).to.deep.equal([[{
        _id: 'doc',
        _rev: undefined,
        history: [{
          rev: '2-a',
          user: 'user',
          request_id: '1234',
          date: new Date(),
          service: 'api',
        }]
      }]]);
    });

    it('should record audit on _bulk_docs', async () => {
      const request = getRequest('/medic/_bulk_docs', 'POST', { docs: [{ _id: 'doc', _rev: '1-a' }], new_edits: true });
      db.allDocs.resolves({ rows: [{ key: 'doc', error: 'not_found' }] });

      await lib.expressCallback(request, [{ ok: true, rev: '1-a', id: 'doc'}], { user: 'user', requestId: '456' });

      expect(db.allDocs.callCount).to.equal(1);
      expect(db.allDocs.args[0]).to.deep.equal([{ keys: ['doc'], include_docs: true }]);
      expect(db.bulkDocs.callCount).to.equal(1);
      expect(db.bulkDocs.args[0]).to.deep.equal([[{
        _id: 'doc',
        _rev: undefined,
        history: [{
          rev: '1-a',
          user: 'user',
          request_id: '456',
          date: new Date(),
          service: 'api',
        }]
      }]]);
    });

    it('should record audit on _bulk_docs with new_edits', async () => {
      const request = getRequest(
        '/medic/_bulk_docs',
        'POST',
        { docs: [{ _id: 'doc', _rev: '1-a' }], new_edits: false }
      );
      db.allDocs.resolves({ rows: [{ key: 'doc', error: 'not_found' }] });

      await lib.expressCallback(request, [], { user: 'user', requestId: '456' });

      expect(db.allDocs.callCount).to.equal(1);
      expect(db.allDocs.args[0]).to.deep.equal([{ keys: ['doc'], include_docs: true }]);
      expect(db.bulkDocs.callCount).to.equal(1);
      expect(db.bulkDocs.args[0]).to.deep.equal([[{
        _id: 'doc',
        _rev: undefined,
        history: [{
          rev: '1-a',
          user: 'user',
          request_id: '456',
          date: new Date(),
          service: 'api',
        }]
      }]]);
    });
  });

  it('should skip auditing ignore docs', async () => {
    const response = getResponse(true, true, false, { ok: true, id: DOC_IDS.SERVICE_WORKER_META, rev: '1-a' });
    db.allDocs.resolves({ rows: [{ key: DOC_IDS.SERVICE_WORKER_META, error: 'not_found' }] });

    await lib.fetchCallback(`http://localhost/medic/${DOC_IDS.SERVICE_WORKER_META}`, { method: 'PUT' }, response);

    expect(db.allDocs.callCount).to.equal(0);
    expect(db.bulkDocs.callCount).to.equal(0);
  });

  it('should add to existent history', async () => {
    const response = getResponse(true, true, false, [{ ok: true, id: 'doc', rev: '1-a' }]);
    db.allDocs.resolves({ rows: [
      {
        key: 'doc',
        id: 'doc',
        doc: {
          _id: 'doc',
          _rev: '1-b',
          history: [ { rev: '1-a', user: 'user', request_id: '44', date: new Date(4000), service: 'sentinel' } ]
        }
      }
    ] });

    const body = { docs: [{ _id: 'doc', _rev: '2-a' }], new_edits: true };
    await lib.fetchCallback('http://localhost/medic/_bulk_docs', { method: 'POST', body }, response, { user: 'user', requestId: '456' });

    expect(db.allDocs.callCount).to.equal(1);
    expect(db.allDocs.args[0]).to.deep.equal([{ keys: ['doc'], include_docs: true }]);
    expect(db.bulkDocs.callCount).to.equal(1);
    expect(db.bulkDocs.args[0]).to.deep.equal([[{
      _id: 'doc',
      _rev: '1-b',
      history: [
        {
          rev: '1-a',
          user: 'user',
          request_id: '44',
          date: new Date(4000),
          service: 'sentinel'
        },
        {
          rev: '1-a',
          user: 'user',
          request_id: '456',
          date: new Date(),
          service: 'api',
        }
      ]
    }]]);
  });

  it('should log rotate when history exceeds length', async () => {
    const response = getResponse(true, true, false, [{ ok: true, id: 'doc', rev: '11-a' }]);
    const oldAuditDoc = {
      _id: 'doc',
      _rev: '1-c',
      history: [
        { rev: '1-a', user: 'user1', request_id: '1', date: new Date(100), service: 'sentinel' },
        { rev: '2-a', user: 'user2', request_id: '2', date: new Date(200), service: 'sentinel' },
        { rev: '3-a', user: 'user1', request_id: '3', date: new Date(300), service: 'sentinel' },
        { rev: '4-a', user: 'user2', request_id: '4', date: new Date(400), service: 'sentinel' },
        { rev: '5-a', user: 'user1', request_id: '5', date: new Date(500), service: 'sentinel' },
        { rev: '6-a', user: 'user2', request_id: '6', date: new Date(600), service: 'sentinel' },
        { rev: '7-a', user: 'user1', request_id: '7', date: new Date(700), service: 'sentinel' },
        { rev: '8-a', user: 'user2', request_id: '8', date: new Date(800), service: 'sentinel' },
        { rev: '9-a', user: 'user1', request_id: '9', date: new Date(900), service: 'sentinel' },
        { rev: '10-a', user: 'user2', request_id: '10', date: new Date(1000), service: 'sentinel' },

      ],
    };
    db.allDocs.resolves({ rows: [
      {
        key: 'doc',
        id: 'doc',
        doc: { ...oldAuditDoc },
      }
    ] });

    const body = { docs: [{ _id: 'doc', _rev: '11-a' }], new_edits: true };
    await lib.fetchCallback('http://localhost/medic/_bulk_docs', { method: 'POST', body }, response, { user: 'user', requestId: '321' });

    expect(db.allDocs.callCount).to.equal(1);
    expect(db.allDocs.args[0]).to.deep.equal([{ keys: ['doc'], include_docs: true }]);
    expect(db.bulkDocs.callCount).to.equal(2);
    expect(db.bulkDocs.args[0]).to.deep.equal([[{ ...oldAuditDoc, _id: 'doc:10-a', _rev: undefined }]]);
    expect(db.bulkDocs.args[1]).to.deep.equal([[
      {
        _id: 'doc',
        _rev: '1-c',
        history: [
          {
            rev: '11-a',
            user: 'user',
            request_id: '321',
            date: new Date(),
            service: 'api',
          }
        ]
      }
    ]]);
  });

  it('should skip adding request ids when request metadata is not set', async () => {
    const response = getResponse(true, true, false, { ok: true, id: 'doc', rev: '1-a' });
    db.allDocs.resolves({ rows: [{ key: 'doc', error: 'not_found' }] });

    await lib.fetchCallback('http://localhost/medic/doc', { method: 'PUT' }, response);

    expect(db.allDocs.callCount).to.equal(1);
    expect(db.allDocs.args[0]).to.deep.equal([{ keys: ['doc'], include_docs: true }]);
    expect(db.bulkDocs.callCount).to.equal(1);
    expect(db.bulkDocs.args[0]).to.deep.equal([[{
      _id: 'doc',
      _rev: undefined,
      history: [{
        rev: '1-a',
        user: 'admin',
        request_id: undefined,
        date: new Date(),
        service: 'api',
      }]
    }]]);
  });

  it('should add correct service field', async () => {
    const response = getResponse(true, true, false, { ok: true, id: 'doc', rev: '1-a' });
    environment.getService.returns('cht-service');
    db.allDocs.resolves({ rows: [{ key: 'doc', error: 'not_found' }] });

    await lib.fetchCallback('http://localhost/medic/doc', { method: 'PUT' }, response);

    expect(db.allDocs.callCount).to.equal(1);
    expect(db.allDocs.args[0]).to.deep.equal([{ keys: ['doc'], include_docs: true }]);
    expect(db.bulkDocs.callCount).to.equal(1);
    expect(db.bulkDocs.args[0]).to.deep.equal([[{
      _id: 'doc',
      _rev: undefined,
      history: [{
        rev: '1-a',
        user: 'admin',
        request_id: undefined,
        date: new Date(),
        service: 'cht-service',
      }]
    }]]);
  });

  describe('recordArchiving', () => {
    it('appends an archive entry to the existing audit doc for each id', async () => {
      const date = 1234567890;
      const existing = {
        _id: 'doc-a',
        _rev: '1-a',
        history: [{ rev: '1-a', user: 'admin', date: new Date(500), service: 'api' }],
      };
      db.allDocs.resolves({ rows: [{ id: 'doc-a', doc: existing }] });

      await lib.recordArchiving(['doc-a'], date);

      expect(db.allDocs.callCount).to.equal(1);
      expect(db.allDocs.args[0]).to.deep.equal([{ keys: ['doc-a'], include_docs: true }]);
      expect(db.bulkDocs.callCount).to.equal(1);
      const written = db.bulkDocs.args[0][0];
      expect(written).to.have.lengthOf(1);
      expect(written[0]._id).to.equal('doc-a');
      expect(written[0]._rev).to.equal('1-a');
      expect(written[0].history).to.deep.equal([
        { rev: '1-a', user: 'admin', date: new Date(500), service: 'api' },
        { date: new Date(date), archived: true },
      ]);
    });

    it('creates a fresh audit doc with the archive entry when none exists', async () => {
      const date = 99;
      db.allDocs.resolves({ rows: [{ key: 'doc-new', error: 'not_found' }] });

      await lib.recordArchiving(['doc-new'], date);

      expect(db.bulkDocs.callCount).to.equal(1);
      expect(db.bulkDocs.args[0][0]).to.deep.equal([{
        _id: 'doc-new',
        _rev: undefined,
        history: [{ date: new Date(date), archived: true }],
      }]);
    });

    it('records archive entries for a mix of existing and new audit docs in one bulk write', async () => {
      const date = 7777;
      db.allDocs.resolves({
        rows: [
          { id: 'doc-a', doc: { _id: 'doc-a', _rev: '1-a', history: [] } },
          { key: 'doc-b', error: 'not_found' },
          { id: 'doc-c', doc: { _id: 'doc-c', _rev: '3-c', history: [{ rev: '3-c', date: new Date(1) }] } },
        ],
      });

      await lib.recordArchiving(['doc-a', 'doc-b', 'doc-c'], date);

      expect(db.bulkDocs.callCount).to.equal(1);
      const written = db.bulkDocs.args[0][0];
      expect(written).to.have.lengthOf(3);

      expect(written[0]._id).to.equal('doc-a');
      expect(written[0]._rev).to.equal('1-a');
      expect(written[0].history).to.deep.equal([{ date: new Date(date), archived: true }]);

      expect(written[1]._id).to.equal('doc-b');
      expect(written[1]._rev).to.be.undefined;
      expect(written[1].history).to.deep.equal([{ date: new Date(date), archived: true }]);

      expect(written[2]._id).to.equal('doc-c');
      expect(written[2]._rev).to.equal('3-c');
      expect(written[2].history).to.deep.equal([
        { rev: '3-c', date: new Date(1) },
        { date: new Date(date), archived: true },
      ]);
    });

    it('writes nothing when called with an empty id list', async () => {
      db.allDocs.resolves({ rows: [] });

      await lib.recordArchiving([], 1000);

      expect(db.allDocs.callCount).to.equal(1);
      expect(db.allDocs.args[0]).to.deep.equal([{ keys: [], include_docs: true }]);
      expect(db.bulkDocs.callCount).to.equal(0);
    });

    it('skips the write entirely when every doc is already recorded as archived', async () => {
      db.allDocs.resolves({ rows: [
        { id: 'doc-a', doc: { _id: 'doc-a', _rev: '2-b', history: [{ date: 100, archived: true }] } },
        { id: 'doc-b', doc: { _id: 'doc-b', _rev: '3-c', history: [{ date: 200, archived: true }] } },
      ] });

      await lib.recordArchiving(['doc-a', 'doc-b'], 300);

      expect(db.bulkDocs.callCount).to.equal(0);
    });

    it('preserves the prior history when appending the archive entry', async () => {
      const date = 42;
      const existingHistory = [
        { rev: '1-a', user: 'alice', date: new Date(10), service: 'api' },
        { rev: '2-b', user: 'bob', date: new Date(20), service: 'sentinel' },
      ];
      db.allDocs.resolves({ rows: [{
        id: 'doc-a',
        doc: { _id: 'doc-a', _rev: '2-b', history: [...existingHistory] },
      }] });

      await lib.recordArchiving(['doc-a'], date);

      const written = db.bulkDocs.args[0][0][0];
      expect(written.history).to.deep.equal([
        ...existingHistory,
        { date: new Date(date), archived: true },
      ]);
    });

    it('does not re-append an archive entry for a doc already recorded as archived', async () => {
      const alreadyArchived = {
        _id: 'doc-a',
        _rev: '2-b',
        history: [
          { rev: '1-a', user: 'alice', date: new Date(10), service: 'api' },
          { date: 100, archived: true },
        ],
      };
      db.allDocs.resolves({ rows: [
        { id: 'doc-a', doc: alreadyArchived },
        { key: 'doc-b', error: 'not_found' },
      ] });

      await lib.recordArchiving(['doc-a', 'doc-b'], 200);

      expect(db.bulkDocs.callCount).to.equal(1);
      const written = db.bulkDocs.args[0][0];
      expect(written).to.have.lengthOf(1);
      expect(written[0]._id).to.equal('doc-b');
      expect(written[0].history).to.deep.equal([{ date: new Date(200), archived: true }]);
    });

    it('throws when any audit doc fails to save, so the batch is retried', async () => {
      db.allDocs.onFirstCall().resolves({ rows: [
        { id: 'doc-a', doc: { _id: 'doc-a', _rev: '1-a', history: [] } },
        { key: 'doc-b', error: 'not_found' },
      ] });
      db.allDocs.resolves({ rows: [{ doc: { _id: 'doc-a', _rev: '2-a', history: [] } }] });
      db.bulkDocs.resolves([{ id: 'doc-a', error: 'conflict', status: 409 }]);
      db.bulkDocs.onFirstCall().resolves([
        { id: 'doc-a', error: 'conflict', reason: 'Document update conflict.' },
        { id: 'doc-b', ok: true, rev: '1-b' },
      ]);

      await expect(lib.recordArchiving(['doc-a', 'doc-b'], 300)).to.be.rejectedWith(
        Error,
        /Failed to record archiving audit entries.*conflict/
      );
      expect(db.bulkDocs.callCount).to.equal(4);
      expect(db.bulkDocs.lastCall.args[0].map(doc => doc._id)).to.deep.equal(['doc-a']);
    });

    it('deduplicates archive markers and reloads the same id after another replica wins', async () => {
      db.allDocs.onFirstCall().resolves({ rows: [{ key: 'a', error: 'not_found' }] });
      db.allDocs.onSecondCall().resolves({ rows: [{ doc: {
        _id: 'a', _rev: '1-other', history: [{ date: 100, archived: true }]
      } }] });
      db.bulkDocs.resolves([{ id: 'a', error: 'conflict' }]);
      await lib.recordArchiving(['a', 'a'], 200);
      expect(db.allDocs.firstCall.args[0].keys).to.deep.equal(['a']);
      expect(db.bulkDocs.callCount).to.equal(1);
      expect(db.allDocs.callCount).to.equal(2);
    });

    it('preserves archive idempotency and a valid page key after rotating an archive marker', async () => {
      const history = Array.from({ length: 9 }, (_, i) => ({ rev: i + '-old' }));
      history.push({ archived: true, date: 99 });
      db.allDocs.onFirstCall().resolves({ rows: [{ doc: { _id: 'a', _rev: '10-old', history } }] });
      const response = getResponse(true, true, false, { id: 'a', rev: '10-new', ok: true });
      await lib.fetchCallback('http://localhost/medic/a', { method: 'PUT' }, response, {});
      const page = db.bulkDocs.firstCall.args[0][0];
      expect(page._id).to.equal('a:8-old');
      expect(page.history).to.deep.equal(history);
      const active = db.bulkDocs.secondCall.args[0][0];
      expect(active.archiveRecorded).to.equal(true);
      expect(active.history[0].rev).to.equal('10-new');
      db.allDocs.resolves({ rows: [{ doc: active }] });
      await lib.recordArchiving(['a'], 200);
      expect(db.bulkDocs.callCount).to.equal(2);
    });

    it('does not throw when every audit doc saves cleanly', async () => {
      db.allDocs.resolves({ rows: [{ key: 'doc-a', error: 'not_found' }] });
      db.bulkDocs.resolves([{ id: 'doc-a', ok: true, rev: '1-a' }]);

      await lib.recordArchiving(['doc-a'], 400);

      expect(db.bulkDocs.callCount).to.equal(1);
    });
  });
});

describe('Audit writers sharing one revision store', () => {
  it('preserves both replicas and one archive marker across a page boundary', async () => {
    const store = new PouchDB('audit-' + require('node:crypto').randomUUID(), { adapter: 'memory' });
    const writers = [rewire('../src/index'), rewire('../src/index')];
    const id = 'audit_parallel';
    const request = { originalUrl: '/' + environment.db + '/_bulk_docs', method: 'POST', body: {} };
    const save = (writer, revisions) => {
      const response = revisions.map(rev => ({ id, rev, ok: true }));
      return writer.expressCallback(request, response, { requestId: revisions[0] });
    };
    try {
      writers.forEach(writer => writer.__set__('db', store));
      const seed = Array.from({ length: 9 }, (_, i) => String(i + 1) + '-seed');
      await save(writers[0], seed);
      await Promise.all([
        save(writers[0], ['10-left', '11-left']),
        save(writers[1], ['10-right', '11-right']),
      ]);
      await Promise.all(writers.map(writer => writer.recordArchiving([id], 1800000000000)));
      const result = await store.allDocs({ include_docs: true });
      expect(result.rows).to.have.lengthOf(2);
      const entries = result.rows.flatMap(row => row.doc.history);
      expect(entries.filter(event => event.archived)).to.have.lengthOf(1);
      const revisions = entries.filter(event => event.rev).map(event => event.rev);
      expect(revisions.sort()).to.deep.equal([...seed, '10-left', '10-right', '11-left', '11-right'].sort());
      expect(result.rows.find(row => row.id !== id).doc.history).to.have.lengthOf(10);
    } finally {
      await store.destroy();
    }
  });
});
