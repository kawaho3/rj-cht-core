const { expect } = require('chai');
const sinon = require('sinon');
const express = require('express');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const db = require('../../../src/db');
const auth = require('../../../src/auth');
const authorization = require('../../../src/middleware/authorization');
const replication = require('../../../src/services/replication/replication');
const controller = require('../../../src/controllers/replication');
const router = require('../../../src/controllers/field-sync');
const schema = require('../../../../core/offline-first/offline_first_chw_field_sync_hardening_schema');
const { createAdapter } = require('../../../../core/offline-first/offline_first_chw_field_sync_hardening_adapter');
const { createService } = require('../../../../core/offline-first/offline_first_chw_field_sync_hardening_service');

const path = '/api/v2/rj_cht_core/offline-first-chw-field-sync-hardening';
const revisions = [{ id: 'private-document', rev: '1-first' }];
const statusError = status => Object.assign(new Error('private provider detail'), { status });
const restore = (key, value) => {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
};

describe('R39-F01 field sync', () => {
  let server;
  let base;
  let user;
  let ticket;
  let docs;
  let secret;
  let tenant;
  let writes;

  before(async () => {
    const app = express();
    app.get('/ids', authorization.getUserCtx, authorization.onlineUserPassThrough, controller.getDocIds);
    app.use(path, router);
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = 'http://127.0.0.1:' + server.address().port;
  });

  after(() => server.close());

  beforeEach(() => {
    secret = process.env.RJ_FIELD_SYNC_SECRET;
    tenant = process.env.RJ_FIELD_SYNC_TENANT_ID;
    process.env.RJ_FIELD_SYNC_SECRET = randomBytes(32).toString('hex');
    process.env.RJ_FIELD_SYNC_TENANT_ID = 'district-one';
    user = { name: 'chw', roles: ['chw'], facility_id: ['north'], contact_id: 'staff' };
    sinon.stub(auth, 'getUserCtx').callsFake(() => Promise.resolve({ name: user.name, roles: user.roles }));
    sinon.stub(auth, 'isOnlineOnly').callsFake(ctx => ctx.roles.includes('admin'));
    sinon.stub(auth, 'getUserSettings').callsFake(() => Promise.resolve(user));
    sinon.stub(replication, 'getContext').resolves({ docIds: ['private-document'], warnDocIds: [], lastSeq: 'seq' });
    sinon.stub(replication, 'getDocIdsRevPairs').resolves(revisions);
    sinon.stub(db.medicLogs, 'allDocs').resolves({ rows: [{ doc: { user: 'chw', count: 1 } }] });
    sinon.stub(db.medic, 'info').resolves({ update_seq: 'seq' });
    docs = new Map();
    writes = 0;
    sinon.stub(db.sentinel, 'get').callsFake(id => {
      if (!docs.has(id)) {
        return Promise.reject(statusError(404));
      }
      return Promise.resolve(structuredClone(docs.get(id)));
    });
    sinon.stub(db.sentinel, 'put').callsFake(doc => {
      if (docs.get(doc._id)?._rev !== doc._rev) {
        return Promise.reject(statusError(409));
      }
      const rev = String(++writes);
      docs.set(doc._id, structuredClone({ ...doc, _rev: rev }));
      return Promise.resolve({ ok: true, rev });
    });
    ticket = schema.offer(user, revisions, 'seq');
  });

  afterEach(() => {
    sinon.restore();
    restore('RJ_FIELD_SYNC_SECRET', secret);
    restore('RJ_FIELD_SYNC_TENANT_ID', tenant);
  });

  const submit = (payload = ticket.payload, key = ticket.key) => fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(payload),
  });
  const read = (id, options) => fetch(base + path + '/' + id, options);
  const stream = (id, cursor = '0') => read(id + '/events', { headers: { 'Last-Event-ID': cursor } });

  it('leaves replication unchanged unless a configured instance and a scoped user are present', async () => {
    process.env.RJ_FIELD_SYNC_SECRET = 'short';
    expect(await (await fetch(base + '/ids')).json()).not.to.have.property('field_sync');
    expect((await submit()).status).to.equal(404);
    process.env.RJ_FIELD_SYNC_SECRET = 'x'.repeat(32);
    for (const facility_id of [[], null, 'unhydrated', [null]]) {
      expect(schema.offer({ ...user, facility_id }, revisions, 'seq')).to.equal(undefined);
    }
    expect(schema.offer(user, [], null)).to.equal(undefined);
  });

  it('issues a signed v1 manifest, commits four transitions and streams a resumable history without patient data',
    async () => {
      const ids = await (await fetch(base + '/ids')).json();
      expect(ids.doc_ids_revs).to.deep.equal(revisions);
      expect(ids.field_sync).to.deep.equal(ticket);
      const accepted = await submit();
      expect(accepted.status).to.equal(202);
      const queued = await accepted.json();
      expect(queued.status).to.equal('queued');
      expect(accepted.headers.get('location')).to.equal(path + '/' + queued.id);
      const events = await stream(queued.id);
      expect(events.headers.get('content-type')).to.include('text/event-stream');
      expect(events.headers.get('cache-control')).to.include('no-store');
      const data = await events.text();
      expect(data.split('event: ' + schema.EVENT)).to.have.length(5);
      const history = data.split('\n').filter(line => line.startsWith('data: ')).map(line => JSON.parse(line.slice(6)));
      expect(history.map(event => event.status)).to.deep.equal([
        'queued', 'counts_match', 'sequence_match', 'completed',
      ]);
      expect(new Set(history.map(event => event.audit_checksum)).size).to.equal(4);
      expect((await (await stream(queued.id, '3')).text()).trim()).to.equal(data.split('\n\n')[3]);
      expect((await stream(queued.id, '4')).status).to.equal(204);
      expect((await stream(queued.id, '5')).status).to.equal(400);
      const result = await (await read(queued.id)).json();
      expect(result).to.deep.equal({
        id: queued.id, version: 1, total_steps: 3, completed_steps: 3,
        status: 'completed', audit_checksum: history[3].audit_checksum,
      });
      const doc = [...docs.values()][0];
      expect(doc).to.include({ type: schema.TYPE, tenant_id: 'district-one', idempotency_key: ticket.key });
      for (const value of ['private-document', '1-first', 'staff', 'north', process.env.RJ_FIELD_SYNC_SECRET]) {
        expect(JSON.stringify([ticket, doc, result, data])).not.to.include(value);
      }
      expect(db.medicLogs.allDocs.firstCall.args[0].keys).to.deep.equal(['replication-count-chw']);
    });

  it('deduplicates concurrent requests and normalizes a reordered graph', async () => {
    const reversed = structuredClone(ticket.payload);
    reversed.steps.reverse();
    reversed.steps[0].after.reverse();
    const responses = await Promise.all([submit(), submit(reversed), submit()]);
    const receipts = await Promise.all(responses.map(res => res.json()));
    expect(new Set(receipts.map(job => job.id)).size).to.equal(1);
    const replay = await submit();
    expect(replay.status).to.equal(200);
    expect((await replay.json()).status).to.equal('completed');
    expect(docs.size).to.equal(1);
    expect(writes).to.equal(4);
    expect(db.medic.info.callCount).to.equal(1);
  });

  it('requests a refresh on a changed sequence or missing count', async () => {
    db.medic.info.resolves({ update_seq: 'advanced' });
    db.medicLogs.allDocs.resolves({ rows: [] });
    const { id } = await (await submit()).json();
    const data = await (await stream(id)).text();
    expect(data).to.include('counts_changed').and.include('sequence_changed').and.include('refresh_required');
  });

  it('rejects foreign users, assignments, roles, tenants and mutated requests without leaking existence', async () => {
    const { id } = await (await submit()).json();
    const original = user;
    for (const change of [{ name: 'coworker' }, { facility_id: ['west'] }, { roles: ['other'] }, { contact_id: 'x' }]) {
      user = { ...original, ...change };
      expect((await read(id)).status).to.equal(404);
      expect((await stream(id)).status).to.equal(404);
      expect((await submit()).status).to.equal(409);
    }
    user = original;
    expect((await submit({ ...ticket.payload, documents: 2 })).status).to.equal(409);
    process.env.RJ_FIELD_SYNC_TENANT_ID = 'district-two';
    expect((await submit()).status).to.equal(409);
    expect((await read(id)).status).to.equal(404);
    expect((await read('malformed')).status).to.equal(404);
    expect(docs.size).to.equal(1);
  });

  it('shares only overlapping reads with identical cookies and checks revocation on the next request', async () => {
    const { id } = await (await submit()).json();
    auth.getUserCtx.resetHistory();
    auth.getUserSettings.resetHistory();
    auth.getUserCtx.callsFake(req => {
      const name = req.headers.cookie === 'session=a' ? user.name : 'other';
      return new Promise(resolve => setTimeout(() => resolve({ name, roles: user.roles }), 40));
    });
    auth.getUserSettings.callsFake(({ name }) => Promise.resolve({ ...user, name }));
    const poll = cookie => read(id, { headers: { cookie } });
    const responses = await Promise.all([poll('session=a'), poll('session=a'), poll('session=b')]);
    expect(responses.map(response => response.status)).to.deep.equal([200, 200, 404]);
    expect(auth.getUserCtx.callCount).to.equal(2);
    expect(auth.getUserSettings.callCount).to.equal(2);
    expect(auth.getUserSettings.firstCall.args[1]).to.deep.equal({ hydrate: false });
    user.inactive = true;
    expect((await poll('session=a')).status).to.equal(403);
    expect(auth.getUserCtx.callCount).to.equal(3);
  });

  it('fails closed for missing, stale, online, inactive and unassigned accounts', async () => {
    auth.getUserCtx.onFirstCall().rejects(statusError(401)).onSecondCall().rejects(statusError(503));
    expect((await submit()).status).to.equal(401);
    expect((await submit()).status).to.equal(503);
    auth.getUserCtx.onThirdCall().resolves({}).onCall(3).rejects(new Error('Failed to authenticate'));
    expect((await submit()).status).to.equal(401);
    expect((await submit()).status).to.equal(401);
    auth.getUserSettings.onFirstCall().rejects(statusError(404)).onSecondCall().resolves({ name: 'other' });
    expect((await submit()).status).to.equal(403);
    expect((await submit()).status).to.equal(403);
    for (const change of [{ roles: ['admin'] }, { inactive: true }, { facility_id: [] }]) {
      auth.getUserSettings.resolves({ ...user, ...change });
      expect((await submit()).status).to.equal(403);
    }
    user.roles = ['admin'];
    expect((await submit()).status).to.equal(403);
    expect(writes).to.equal(0);
  });

  it('bounds untrusted input and rejects malformed or cyclic graphs before storage', async () => {
    const { steps } = ticket.payload;
    for (const edit of [
      { version: 2 }, { documents: -1 }, { documents: 1.5 }, { manifest: 'bad' }, { sequence: false },
      { patient: 'forbidden' }, { tenant_id: 'another' }, { steps: [] }, { steps: [...steps, steps[0]] },
      { steps: [steps[0], ...steps.slice(0, 2)] },
      ...[
        null, { id: 'execute', after: [] }, { id: 'counts', after: ['counts'] },
        { id: 'counts', after: ['checkpoint'] }, { id: 'counts', after: ['unknown'] },
        { id: 'counts', after: ['sequence', 'sequence'] }, { id: 'counts', after: ['sequence'] },
      ].map(step => ({ steps: [step, ...steps.slice(1)] })),
    ]) {
      expect((await submit({ ...ticket.payload, ...edit })).status).to.equal(400);
    }
    expect((await submit(ticket.payload, '')).status).to.equal(400);
    expect((await submit({ text: 'x'.repeat(2100) })).status).to.equal(413);
    expect(writes).to.equal(0);
  });

  it('refuses tampered audit history, payload, owner, and terminal state', async () => {
    const { id } = await (await submit()).json();
    const original = [...docs.values()][0];
    for (const change of [
      { events: [] }, { audit_checksum: 'x' }, { status: 'queued' }, { payload_json: {} },
      { events: [{ ...original.events[0], step: 'altered' }, ...original.events.slice(1)] },
    ]) {
      docs.set(original._id, { ...original, ...change });
      expect((await read(id)).status).to.equal(500);
    }
    docs.set(original._id, { ...original, tenant_id: 'foreign' });
    expect((await read(id)).status).to.equal(404);
  });

  it('returns a retryable, redacted fallback within 500 ms when a provider stalls', async () => {
    const provider = Promise.withResolvers();
    auth.getUserCtx.returns(provider.promise);
    const start = performance.now();
    const res = await submit().finally(() => provider.resolve({ name: user.name, roles: user.roles }));
    expect(res.status).to.equal(503);
    expect(performance.now() - start).to.be.below(500);
    expect(res.headers.get('retry-after')).to.equal('15');
    const error = await res.json();
    expect(error).to.deep.equal({
      code: 'OWN39_PROVIDER_UNAVAILABLE', retryable: true,
      degraded_fallback_used: true, correlation_id: error.correlation_id,
    });
    expect(error.correlation_id).to.be.a('string').and.not.empty;
    await new Promise(resolve => setImmediate(resolve));
    expect(auth.getUserSettings.called).to.equal(false);
    expect(writes).to.equal(0);
  });

  it('reserves response time before the device timeout and discards late permission results', async () => {
    const late = Promise.withResolvers();
    auth.getUserSettings.onFirstCall().callsFake(() => {
      setTimeout(() => late.resolve(user), 300);
      return late.promise;
    });
    const fallback = await submit();
    await late.promise;
    await new Promise(resolve => setImmediate(resolve));
    expect(fallback.status).to.equal(503);
    expect(fallback.headers.get('retry-after')).to.equal('15');
    expect(writes).to.equal(0);
    expect(db.sentinel.get.called).to.equal(false);
    const retry = await submit();
    expect(retry.status).to.equal(202);
    expect(docs.size).to.equal(1);
  });

  it('resumes after restart at the first unfinished stage and ignores late CAS collisions', async () => {
    const actor = schema.principal(schema.configuration(), user);
    const storage = {
      read: db.sentinel.get, write: db.sentinel.put,
      count: sinon.stub().resolves(1), sequence: sinon.stub().onFirstCall().rejects(statusError(503)).resolves('seq'),
    };
    const paused = sinon.stub();
    const worker = () => createService(storage, paused);
    const run = service => service.submit(actor, ticket.key, ticket.payload);
    const { id } = await run(worker());
    await new Promise(resolve => setImmediate(resolve));
    expect(paused.args).to.deep.equal([[id]]);
    expect((await worker().get(actor, id)).status).to.equal('counts_match');
    await Promise.all([run(worker()), run(worker())]);
    await new Promise(resolve => setImmediate(resolve));
    expect((await worker().get(actor, id)).status).to.equal('completed');
    expect(storage.count.callCount).to.equal(1);
    expect(paused.callCount).to.equal(1);
    expect(writes).to.equal(4);
  });

  it('retries only temporary provider errors and probes once after a five-failure circuit break', async () => {
    const now = sinon.stub(Date, 'now').returns(10000);
    db.sentinel.get.rejects(statusError(429)).onFirstCall().rejects(statusError(502));
    sinon.stub(db.sentinel, 'info').resolves({});
    const adapter = createAdapter(db);
    const readError = () => adapter.read('opaque').catch(err => err.status);
    expect(await readError()).to.equal(503);
    expect(db.sentinel.get.callCount).to.equal(4);
    expect(await readError()).to.equal(503);
    expect(await readError()).to.equal(503);
    expect(db.sentinel.get.callCount).to.equal(5);
    now.returns(25000);
    db.sentinel.get.rejects(statusError(403));
    expect(await readError()).to.equal(403);
    expect(db.sentinel.info.callCount).to.equal(1);
    expect(db.sentinel.get.callCount).to.equal(6);
  });

  it('limits outstanding calls even when a provider hangs', async () => {
    let release;
    db.sentinel.get.returns(new Promise(resolve => release = resolve));
    const adapter = createAdapter(db);
    const reads = Array.from({ length: 128 }, () => adapter.read('opaque'));
    expect(await adapter.read('opaque').catch(err => err.status)).to.equal(503);
    release('ok');
    await Promise.all(reads);
    expect(await adapter.read('opaque')).to.equal('ok');
  });

  it('bounds the number of concurrent jobs, retaining recoverable checkpoints', async () => {
    let release;
    const stalled = new Promise(resolve => release = resolve);
    const service = createService({
      read: db.sentinel.get, write: db.sentinel.put, count: () => stalled, sequence: () => 'seq',
    }, sinon.stub());
    const actor = schema.principal(schema.configuration(), user);
    const start = seq => {
      const { key, payload } = schema.offer(user, revisions, seq);
      return service.submit(actor, key, payload);
    };
    await Promise.all(Array.from({ length: 64 }, (_, index) => start(index)));
    expect(await start(64).catch(err => err.syncStatus)).to.equal(503);
    release(1);
    await new Promise(resolve => setImmediate(resolve));
    expect((await start(64)).status).to.equal('queued');
    await new Promise(resolve => setImmediate(resolve));
    expect((await start(64)).status).to.equal('refresh_required');
  });

  it('never treats a failed CouchDB write or unreadable persisted job as successful', async () => {
    db.sentinel.put.onFirstCall().resolves({ ok: false }).onSecondCall().rejects(statusError(403));
    db.sentinel.get.rejects(statusError(403));
    expect((await submit()).status).to.equal(503);
    expect((await submit()).status).to.equal(503);
    expect((await read('1'.repeat(64))).status).to.equal(503);
    auth.getUserSettings.rejects(statusError(503));
    expect((await submit()).status).to.equal(503);
    expect(writes).to.equal(0);
  });

  it('checks replay bounds and returns a redacted stream error if storage stops mid-stream', async () => {
    let resume;
    db.medic.info.returns(new Promise(resolve => resume = resolve));
    const { id } = await (await submit()).json();
    expect((await stream(id, '4')).status).to.equal(400);
    const ongoing = await stream(id);
    db.sentinel.get.rejects(statusError(403));
    const data = await ongoing.text();
    expect(data).to.include('event: error').and.include('OWN39_PROVIDER_UNAVAILABLE');
    expect(data).not.to.include('private provider detail');
    resume({ update_seq: 'seq' });
    await new Promise(resolve => setImmediate(resolve));
  });

  it('stops streaming new progress after the worker loses access to the original assignment', async () => {
    let release;
    db.medic.info.returns(new Promise(resolve => release = resolve));
    const { id } = await (await submit()).json();
    const ongoing = await stream(id);
    expect(ongoing.status).to.equal(200);
    user.facility_id = ['another-facility'];
    release({ update_seq: 'seq' });
    const data = await ongoing.text();
    expect(data).to.include('event: error').and.include('NOT_FOUND');
    expect(data).not.to.include('"status":"completed"');
    expect(data).not.to.include('another-facility');
    expect((await stream(id)).status).to.equal(404);
  });
});
