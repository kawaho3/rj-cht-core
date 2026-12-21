const { expect } = require('chai');
const sinon = require('sinon');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const os = require('node:os');
const { EventEmitter, once } = require('node:events');
const { execFile, execFileSync } = require('node:child_process');
const { promisify } = require('node:util');
const { WebSocket } = require('ws');
const express = require('express');
const { Yaml } = require('@stoplight/spectral-parsers');
const { SENTINEL_METADATA } = require('@medic/constants');
const auth = require('../../../src/auth');
const db = require('../../../src/db');
const controller = require('../../../src/controllers/fhir-bridge');
const client = require('../../../../scripts/fhir/bridge');
const { createCodec, apply } = require('../../../../scripts/fhir/codec');
const { toFHIR, toDHIS, normalize } = require('../../../../core/fhir/profile');
const schema = require('../../../../core/fhir/fhir_r4_dhis2_interoperability_bridge_schema');
const { createAdapter } = require('../../../../core/fhir/fhir_r4_dhis2_interoperability_bridge_adapter');
const { createService, reconcile, project } =
  require('../../../../core/fhir/fhir_r4_dhis2_interoperability_bridge_service');

const dataSet = 'Set00000001';
const period = '202604';
const orgUnit = 'Org00000001';
const dataElement = 'Ele00000001';
const data = value => ({ dataSet, period, dataValues: [{ dataElement, orgUnit, value: String(value) }] });
const replica = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const provider = status => Object.assign(new Error('private detail'), { status });

describe('R39-F03 FHIR and DHIS2 bridge', () => {
  let directory;
  let server;
  let config;
  let options;
  let keys;
  let codec;
  let packet;
  let docs;
  let feed;
  let sockets;
  const prepare = (value, state, writer = replica) => codec.prepare(data(value), writer, state);
  const submit = (input = packet) => client.request(options, '', input.body, input.key);
  const get = (after = '', settings = options) => client.request(settings, '/' + packet.body.id + after);
  const connect = (after = '', headers = { cookie: 'operator' }, origin = options.origin) => {
    const url = options.origin.replace('https:', 'wss:') + schema.PATH + '/' + packet.body.id + '/events' + after;
    const ws = new WebSocket(url, { ca: options.ca, origin, headers });
    sockets.push(ws);
    return ws;
  };
  const receive = async ws => {
    const [bytes, binary] = await once(ws, 'message');
    expect(binary).to.equal(true);
    return JSON.parse(bytes);
  };

  before(async function() {
    this.timeout(10000);
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'rj-fhir-'));
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
      '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', 'tls.key', '-out', 'https-ca.crt',
    ], { cwd: directory, stdio: 'ignore' });
    const read = name => fs.readFileSync(path.join(directory, name));
    const write = (name, value) => fs.writeFileSync(path.join(directory, name), value, { mode: 0o600 });
    const pair = crypto.generateKeyPairSync('ed25519');
    write('audit.key', crypto.randomBytes(32));
    write('r08.pub', pair.publicKey.export({ type: 'spki', format: 'pem' }));
    write('r08.key', pair.privateKey.export({ type: 'pkcs8', format: 'pem' }));
    write('r08-exporter.key', crypto.randomBytes(32));
    const app = express();
    server = https.createServer({ key: read('tls.key'), cert: read('https-ca.crt') }, app);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'https://127.0.0.1:' + server.address().port;
    config = controller.configure('synthetic', origin, directory);
    keys = { tenant: config.tenant, name: 'operator', exporter: read('r08-exporter.key'), signer: read('r08.key') };
    options = { ca: read('https-ca.crt'), cookie: keys.name, origin };
    const bridge = controller.createBridge(config);
    server.on('upgrade', bridge.upgrade);
    app.use(schema.PATH, bridge.router);
  });

  beforeEach(() => {
    sockets = [];
    docs = new Map();
    codec = createCodec(keys);
    packet = prepare(7);
    feed = new EventEmitter();
    feed.cancel = sinon.spy();
    sinon.stub(auth, 'getUserCtx').callsFake(({ headers }) => Promise.resolve({ name: headers.cookie, roles: [] }));
    sinon.stub(auth, 'isOnlineOnly').returns(true);
    sinon.stub(auth, 'hasAllPermissions').returns(true);
    sinon.stub(db.sentinel, 'info').resolves({ update_seq: '21-ABC' });
    sinon.stub(db.sentinel, 'changes').returns(feed);
    sinon.stub(db.sentinel, 'get').callsFake(id => docs.has(id) ?
      Promise.resolve(structuredClone(docs.get(id))) : Promise.reject(provider(404)));
    sinon.stub(db.sentinel, 'put').callsFake(doc => {
      if (docs.get(doc._id)?._rev !== doc._rev) {
        return Promise.reject(provider(409));
      }
      const rev = crypto.randomUUID();
      docs.set(doc._id, structuredClone({ ...doc, _rev: rev }));
      return Promise.resolve({ ok: true, rev });
    });
  });

  afterEach(async () => {
    await Promise.all(sockets.filter(ws => ws.readyState !== WebSocket.CLOSED).map(ws => {
      const closed = once(ws, 'close');
      ws.terminate();
      return closed;
    }));
    sinon.restore();
  });

  after(() => {
    server.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it('matches the published v1 HTTP and binary event contracts', async () => {
    const filename = path.resolve(__dirname, '../../../../core/fhir/openapi.yml');
    const spec = Yaml.parse(fs.readFileSync(filename, 'utf8'));
    expect(spec.diagnostics).to.be.empty;
    const { info, paths, components } = spec.data;
    expect(info.version).to.equal('1.0.0');
    const { Delta, Receipt, Frame, Clock } = components.schemas;
    expect(paths[schema.PATH].post.parameters[0].name).to.equal('Idempotency-Key');
    expect(paths[schema.PATH + '/{id}/events'].get.responses['101']['x-frame-schema'].$ref)
      .to.equal('#/components/schemas/Frame');
    expect(Delta.properties.changes.maxItems).to.equal(schema.MAX_VALUES);
    expect(Clock.maxProperties).to.equal(schema.MAX_REPLICAS);
    expect(packet.body).to.have.all.keys(Delta.required);
    expect(packet.body.encryption).to.equal(Delta.properties.encryption.enum[0]);
    const receipt = await submit();
    expect(receipt).to.have.all.keys(Receipt.required);
    expect(receipt.event).to.equal(Receipt.properties.event.enum[0]);
    const frame = await receive(connect());
    expect(frame).to.have.all.keys([...Receipt.required, ...Frame.allOf[1].required]);
    expect(frame.entries[0]).to.have.all.keys(Frame.allOf[1].properties.entries.items.required);
    expect(frame).to.deep.equal(await get());
  });

  it('round trips a monthly report with zeros and dimensions through a FHIR R4 collection', () => {
    const report = data(0);
    report.dataValues.push({ dataElement, orgUnit, value: '91',
      categoryOptionCombo: 'Cat00000001', attributeOptionCombo: 'Att00000001' });
    const bundle = toFHIR(report);
    expect(bundle.type).to.equal('collection');
    const observation = bundle.entry[0].resource;
    expect(observation).to.include({
      resourceType: 'Observation', status: 'final', effectiveDateTime: '2026-04', valueInteger: 0,
    });
    expect(observation.subject.identifier.value).to.equal(orgUnit);
    expect(toDHIS(bundle)).to.deep.equal(report);
    expect(toFHIR(toDHIS(bundle))).to.deep.equal(bundle);
    expect(toDHIS(toFHIR({ ...report, dataValues: [] })).dataValues).to.deep.equal([]);
    expect(normalize({ dataSet, period, orgUnit, dataValues: [{ dataElement, value: 7 }] })).to.deep.equal(data(7));
  });

  it('rejects patient records, invalid periods, fractions, overflow and ambiguous duplicate cells', () => {
    const report = data(1);
    const row = report.dataValues[0];
    for (const bad of [
      { period: '202613' }, { dataSet: '../form' }, { dataValues: [row, row] },
      { dataValues: [{ ...row, subject: 'private' }] }, { orgUnit: 'Org00000002' }, { dataValues: null },
      { dataValues: [{ ...row, categoryOptionCombo: 'bad' }] }, { completeDate: 'yesterday' },
    ]) {
      expect(() => normalize({ ...report, ...bad })).to.throw('INVALID_REPORT');
    }
    for (const value of [-1, '2.5', '01', {}, 2147483648]) {
      expect(() => normalize({ ...report, dataValues: [{ ...row, value }] })).to.throw('INVALID_REPORT');
    }
    for (const edit of [
      { resourceType: 'Patient' }, { subject: { reference: 'Patient/1' } }, { effectiveDateTime: '2024-01' },
      { status: 'preliminary' }, { extension: [{ url: 'unknown', valueCode: orgUnit }] }, { code: { coding: [] } },
    ]) {
      const bundle = toFHIR(report);
      Object.assign(bundle.entry[0].resource, edit);
      expect(() => toDHIS(bundle)).to.throw('INVALID_REPORT');
    }
  });

  it('stores only authenticated ciphertext and recovers DHIS2 and FHIR on the client', async () => {
    const result = await client.send(options, codec.prepare(toFHIR(data(7)), replica));
    expect(result).to.include({ status: 'committed', cursor: 1, event: schema.EVENT, id: packet.body.id });
    const state = apply(null, await get());
    expect(state.audit_checksum).to.equal(result.audit_checksum);
    expect(codec.decode(state, dataSet, period, 'dhis2')).to.deep.equal(data(7));
    expect(codec.decode(state, dataSet, period, 'fhir')).to.deep.equal(toFHIR(data(7)));
    const stored = [...docs.values()][0];
    expect(stored).to.include({ tenant_id: config.tenant, type: schema.TYPE, idempotency_key: packet.key });
    for (const field of [orgUnit, dataElement, dataSet, 'operator', 'valueInteger']) {
      expect(JSON.stringify(stored)).not.to.include(field);
    }
    const wrong = createCodec({ ...keys, exporter: crypto.randomBytes(32) });
    expect(() => wrong.decode(state, dataSet, period, 'dhis2')).to.throw('INVALID_STREAM');
    state.entries[0].time++;
    expect(() => codec.decode(state, dataSet, period, 'fhir')).to.throw();
    expect(() => apply(null, state)).to.throw('STATE_INTEGRITY');
  });

  it('deduplicates simultaneous mutations across revision conflicts and rejects equivocation', async () => {
    const [one, two] = await Promise.all([submit(), submit()]);
    expect(one).to.deep.equal(two);
    expect((await get()).cursor).to.equal(1);
    await expect(submit(prepare(9))).to.be.rejectedWith('409');
    expect(await submit()).to.deep.equal(one);
    expect(docs.size).to.equal(1);
  });

  it('converges in either arrival order, advances causally, and keeps deleted cells deleted', async () => {
    const concurrent = prepare(8, null, other);
    await submit();
    await submit(concurrent);
    const first = await get();
    expect(codec.decode(first, dataSet, period, 'dhis2')).to.deep.equal(data(8));
    docs.clear();
    await submit(concurrent);
    await submit();
    const second = await get();
    expect(first.state_checksum).to.equal(second.state_checksum);
    expect(first.entries).to.deep.equal(second.entries);
    expect(first.audit_checksum).not.to.equal(second.audit_checksum);
    const removal = codec.prepare(data(8), replica, first, true);
    await submit(removal);
    await submit(prepare(12, null, crypto.randomUUID()));
    const deleted = apply(first, await get('?since=2'));
    expect(codec.decode(deleted, dataSet, period, 'dhis2').dataValues).to.deep.equal([]);
    expect(deleted.entries[0].box).to.equal(null);
    await submit(prepare(3, deleted, other));
    expect(codec.decode(await get(), dataSet, period, 'dhis2')).to.deep.equal(data(3));
  });

  it('joins disjoint writes without dropping a losing replica and rejects clock gaps and regression', async () => {
    const different = data(12);
    different.dataValues[0].orgUnit = 'Org00000002';
    await Promise.all([submit(), submit(codec.prepare(different, other))]);
    const state = await get();
    expect(state.entries).to.have.length(2);
    await submit(prepare(10, state));
    const fake = clock => prepare(2, { id: packet.body.id, clock });
    for (const clock of [{ [replica]: 2 }, { [replica]: 7 }, { [replica]: 2, [other]: 4 }]) {
      await expect(submit(fake(clock))).to.be.rejectedWith('409');
    }
    expect((await get()).cursor).to.equal(3);
  });

  it('compacts snapshots while retaining resumable changes and refusing stale edits', async function() {
    this.timeout(15000);
    const service = createService(config, createAdapter(db), () => {});
    const actor = { name: keys.name, owner: 'opaque' };
    let state;
    const history = [];
    for (let i = 0; i < 70; i++) {
      const change = prepare(i, state);
      const receipt = await service.commit(actor, change.key, change.body, () => actor);
      history.push({ change, receipt });
      state = project(await service.read(actor, change.body.id), 0);
    }
    expect(state.entries).to.have.length(1);
    const stored = [...docs.values()][0];
    expect(stored.replays).to.have.length(64);
    const retry = ({ change }) => service.commit(actor, change.key, change.body, () => actor);
    await expect(retry(history[4])).to.be.rejectedWith('CLOCK_CONFLICT');
    expect(await retry(history[5])).to.deep.equal(history[5].receipt);
    expect(await retry(history[69])).to.deep.equal(history[69].receipt);
    expect(db.sentinel.put.callCount).to.equal(70);
    expect(project(stored, 69).entries).to.have.length(1);
    expect(project(stored, 70).entries).to.have.length(0);
    expect(() => project(stored, 99)).to.throw('CURSOR_AHEAD');
    await expect(service.commit(actor, packet.key, packet.body)).to.be.rejectedWith('CLOCK_CONFLICT');
    expect(codec.decode(state, dataSet, period, 'dhis2')).to.deep.equal(data(69));
  });

  it('streams binary updates, handles a remote writer, and catches up only changed cells', async () => {
    await submit();
    const ws = connect();
    const initial = await receive(ws);
    expect(initial).to.deep.equal(await get());
    expect(db.sentinel.changes.firstCall.args[0]).to.include({ since: '21-ABC', live: true });
    const next = receive(ws);
    await submit(prepare(42, initial));
    const changed = await next;
    expect(changed).to.include({ from: 1, cursor: 2, kind: 'delta' });
    const second = apply(initial, changed);
    expect(second).to.deep.equal(await get());
    const remote = createService(config, createAdapter(db), () => {});
    const third = prepare(13, second);
    const owner = schema.mac(config.secret, [config.tenant, keys.name]);
    await remote.commit({ name: keys.name, owner }, third.key, third.body, () => ({ owner }));
    const update = receive(ws);
    feed.emit('change', { doc: [...docs.values()][0] });
    expect((await update).cursor).to.equal(3);
    const catchup = await receive(connect('?since=1'));
    expect(catchup.entries).to.have.length(1);
    expect(apply(initial, catchup)).to.deep.equal(await get());
    expect(() => apply(second, catchup)).to.throw('SYNC_GAP');
    expect(db.sentinel.changes.calledOnce).to.equal(true);
  });

  it('streams to 50 concurrent sessions without opening a separate changes feed per socket', async function() {
    this.timeout(10000);
    await submit();
    const peers = Array.from({ length: 50 }, () => connect());
    const [initial] = await Promise.all(peers.map(receive));
    const updates = peers.map(receive);
    await submit(prepare(14, initial));
    const frames = await Promise.all(updates);
    expect(frames.every(frame => frame.cursor === 2 && frame.entries.length === 1)).to.equal(true);
    expect(db.sentinel.changes.calledOnce).to.equal(true);
  });

  it('resumes a client with a verified snapshot and cancels without leaking a listener', async () => {
    await submit();
    const initial = await get();
    await submit(prepare(9, initial));
    const stop = new AbortController();
    const state = await client.watch(options, initial.id, initial, () => stop.abort(), stop.signal);
    expect(state).to.deep.equal(await get());
    expect(feed.cancel.calledOnce).to.equal(true);
    const unauthorized = { ...options, cookie: 'other' };
    await expect(client.watch(unauthorized, initial.id, null, () => {}, new AbortController().signal))
      .to.be.rejectedWith('Subscription denied');
  });

  it('prevents cross-account and cross-tenant access through REST and WebSocket', async () => {
    await submit();
    const different = { ...options, cookie: 'other' };
    await expect(get('', different)).to.be.rejectedWith('404');
    await expect(client.send(different, packet)).to.be.rejectedWith('403');
    const foreign = createCodec({ ...keys, tenant: 'other' });
    await expect(submit(foreign.prepare(data(9), replica))).to.be.rejectedWith('403');
    const wrong = { ...config, tenant: 'other' };
    const actor = { name: keys.name, owner: schema.mac(config.secret, [config.tenant, keys.name]) };
    await expect(createService(wrong, createAdapter(db)).read(actor, packet.body.id)).to.be.rejectedWith('NOT_FOUND');
    for (const [headers, origin, status] of [
      [{}, options.origin, 401], [{ cookie: 'other' }, options.origin, 404],
      [{ cookie: 'operator' }, 'https://other.invalid', 403],
    ]) {
      const [err] = await once(connect('', headers, origin), 'error');
      expect(err.message).to.include(String(status));
    }
    expect(db.sentinel.changes.called).to.equal(false);
  });

  it('rechecks permission before broadcasting, closes on feed errors and rejects frames from subscribers', async () => {
    await submit();
    const ws = connect();
    const state = await receive(ws);
    const closed = once(ws, 'close');
    auth.isOnlineOnly.onCall(auth.isOnlineOnly.callCount + 2).returns(false);
    await submit(prepare(9, state));
    expect((await closed)[0]).to.equal(1008);
    const second = connect();
    await receive(second);
    const denied = once(second, 'close');
    second.send('private');
    expect((await denied)[0]).to.equal(1008);
    const third = connect();
    await receive(third);
    const unavailable = once(third, 'close');
    feed.emit('error', provider(503));
    expect((await unavailable)[0]).to.equal(1013);
  });

  it('refuses malformed or future cursors and corrupted history', async () => {
    await submit();
    await expect(get('?since=01')).to.be.rejectedWith('400');
    await expect(get('?since=100')).to.be.rejectedWith('409');
    const [bad] = await once(connect('?since=8'), 'error');
    expect(bad.message).to.include('409');
    await expect(client.request(options, '/bad')).to.be.rejectedWith('404');
    const doc = [...docs.values()][0];
    doc.payload_json.clock[replica]++;
    await expect(get()).to.be.rejectedWith('500');
    await expect(submit()).to.be.rejectedWith('500');
  });

  it('checks a closed schema, signature, idempotency key, bounds and ordering before writing', async () => {
    const { body, key } = packet;
    const cell = body.changes[0];
    for (const edit of [
      { version: 0 }, { replica: 'other' }, { encryption: 'plaintext' }, { patient: {} }, { tenant: 'other' },
      { changes: [] }, { changes: Array(257).fill(cell) }, { changes: [cell, cell] },
      { clock: { [replica]: -1 } }, { clock: { [replica]: 1, x: 1 } }, { clock: {} },
      { changes: [{ ...cell, box: 'plaintext' }] }, { changes: [{ ...cell, name: 'wrong' }] }, { signature: '' },
    ]) {
      expect(() => schema.parse(config, keys, key, { ...body, ...edit })).to.throw('INVALID');
    }
    await expect(client.request(options, '', body, 'wrong')).to.be.rejectedWith('400');
    await expect(submit({ key, body: { ...body, changes: [{ ...cell, box: null }] } })).to.be.rejectedWith('403');
    await expect(submit({ key, body: { data: 'x'.repeat(200000) } })).to.be.rejectedWith('413');
    expect(docs.size).to.equal(0);
  });

  it('rejects object property names even when merging changes outside the HTTP parser', () => {
    const previous = { clock: {}, entries: [], frontiers: {}, changed: {} };
    for (const name of ['__proto__', 'constructor', 'prototype']) {
      const changes = [{ tag: name, box: null }];
      expect(() => reconcile(previous, { ...packet.body, changes }, 1)).to.throw('INVALID_DELTA');
      const poisoned = { ...packet.body, replica: name, clock: { [name]: 1 } };
      expect(() => reconcile(previous, poisoned, 1)).to.throw('INVALID_CLOCK');
    }
    expect(previous).to.deep.equal({ clock: {}, entries: [], frontiers: {}, changed: {} });
  });

  it('bounds the replica set and number of cells including tombstones', () => {
    const full = Array.from({ length: schema.MAX_REPLICAS }, () => [crypto.randomUUID(), 1]);
    const previous = { clock: Object.fromEntries(full), entries: [], frontiers: {}, changed: {} };
    expect(() => reconcile(previous, packet.body, 20)).to.throw('REPLICA_LIMIT');
    previous.clock = {};
    previous.entries = Array.from({ length: 256 }, (_, i) => ({ tag: String(i), box: null }));
    expect(() => reconcile(previous, packet.body, 90)).to.throw('VALUE_LIMIT');
  });

  it('requires a live online CHT session and export permission, including at reconnect', async () => {
    auth.getUserCtx.onFirstCall().rejects(provider(401)).onSecondCall().resolves({});
    await expect(submit()).to.be.rejectedWith('401');
    await expect(submit()).to.be.rejectedWith('401');
    auth.isOnlineOnly.onFirstCall().returns(false);
    await expect(submit()).to.be.rejectedWith('403');
    auth.hasAllPermissions.returns(false);
    await expect(submit()).to.be.rejectedWith('403');
    auth.hasAllPermissions.withArgs(sinon.match.any, ['can_export_all']).returns(true);
    await submit();
    const [err] = await once(connect('/wrong'), 'error');
    expect(err.message).to.include('404');
    expect(docs.size).to.equal(1);
  });

  it('returns the safe fallback within 500 ms on a stalled provider', async () => {
    db.sentinel.get.returns(new Promise(() => {}));
    const start = performance.now();
    const result = await new Promise((resolve, reject) => {
      const req = https.get(options.origin + schema.PATH + '/' + packet.body.id, {
        ca: options.ca, headers: { cookie: 'operator' },
      }, res => {
        let text = '';
        res.on('data', part => text += part);
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text), headers: res.headers }));
      });
      req.on('error', reject);
    });
    expect(performance.now() - start).to.be.below(500);
    expect(result.status).to.equal(503);
    expect(result.headers['retry-after']).to.equal('15');
    expect(result.body).to.include({
      code: 'OWN39_PROVIDER_UNAVAILABLE', retryable: true, degraded_fallback_used: true,
    });
    expect(result.body.correlation_id).to.be.a('string');
    expect(JSON.stringify(result.body)).not.to.include('private detail');
  });

  it('handles a lost acknowledgement and retries a failed database probe after cooldown', async () => {
    db.sentinel.put.onFirstCall().callsFake(doc => {
      docs.set(doc._id, structuredClone({ ...doc, _rev: '1-abc' }));
      return Promise.reject(provider(503));
    });
    expect((await submit()).cursor).to.equal(1);
    expect(db.sentinel.put.callCount).to.equal(2);
    const clock = sinon.stub(Date, 'now').returns(5000);
    const adapter = createAdapter(db);
    db.sentinel.get.resetHistory();
    db.sentinel.get.rejects(provider(429));
    for (let i = 0; i < 3; i++) {
      await expect(adapter.read('job')).to.be.rejectedWith('unavailable');
    }
    expect(db.sentinel.get.callCount).to.equal(5);
    clock.returns(20001);
    db.sentinel.get.resolves({});
    await adapter.read('job');
    expect(db.sentinel.info.calledOnce).to.equal(true);
  });

  it('rechecks the authenticated account and permissions before every CAS retry', async () => {
    auth.getUserCtx.onSecondCall().resolves({ name: 'different' });
    await expect(submit()).to.be.rejectedWith('403');
    expect(db.sentinel.put.called).to.equal(false);
    db.sentinel.put.onFirstCall().rejects(provider(409));
    auth.isOnlineOnly.onCall(auth.isOnlineOnly.callCount + 2).returns(false);
    await expect(submit()).to.be.rejectedWith('403');
    expect(db.sentinel.put.calledOnce).to.equal(true);
    expect(docs.size).to.equal(0);
  });

  it('refuses stuck CAS writes and ambiguous database responses', async () => {
    db.sentinel.put.rejects(provider(409));
    await expect(submit()).to.be.rejectedWith('503');
    expect(db.sentinel.put.callCount).to.equal(6);
    db.sentinel.put.resolves({});
    await expect(submit()).to.be.rejectedWith('503');
    db.sentinel.put.rejects(provider(403));
    await expect(submit()).to.be.rejectedWith('503');
  });

  it('uses opaque Sentinel checkpoints and filters monthly CHT targets by location', async () => {
    const seq = '34-XYZ';
    const filters = { version: 1, dataSet, period, orgUnit };
    const source = sinon.stub().resolves({ dataValues: [
      { dataElement, orgUnit, value: 7 }, { dataElement, orgUnit: 'Org00000002', value: 2 },
    ] });
    const adapter = createAdapter(db, source);
    const changes = sinon.stub(db.medic, 'changes').resolves({ results: [], last_seq: '34-different-token' });
    changes.onFirstCall().resolves({ results: [{ id: 'pending' }] });
    db.sentinel.get.resolves({ value: 'earlier' });
    await expect(adapter.source(filters)).to.be.rejectedWith('unavailable');
    expect(source.called).to.equal(false);
    db.sentinel.get.resolves({ value: seq });
    expect(await adapter.source(filters)).to.deep.equal(data(7));
    expect(db.sentinel.get.calledWith(SENTINEL_METADATA.TRANSITIONS_SEQ)).to.equal(true);
    const date = { from: new Date(2026, 3, 15).getTime() };
    expect(source.firstCall.args[0]).to.deep.equal({ dataSet, orgUnit, date });
    expect(changes.lastCall.args[0].since).to.equal('34-different-token');
    changes.onCall(changes.callCount + 1).resolves({ results: [{ id: 'a-new-report' }] });
    await expect(adapter.source(filters)).to.be.rejectedWith('unavailable');
    source.rejects({ code: 400 });
    await expect(adapter.source(filters)).to.be.rejectedWith('INVALID_FILTERS');
    source.rejects(provider(403));
    await expect(adapter.source(filters)).to.be.rejectedWith('private detail');
    await expect(client.request(options, '/source', { ...filters, period: 'bad' })).to.be.rejectedWith('400');
  });

  it('keeps the bridge off by default and refuses invalid tenant, origin, keys and HTTP', async () => {
    sinon.stub(process, 'env').value({ ...process.env, RJ_FHIR_TENANT_ID: '' });
    controller.start({});
    const sendStatus = sinon.spy();
    controller.route({}, { sendStatus });
    expect(sendStatus.calledOnceWithExactly(404)).to.equal(true);
    expect(() => controller.configure('a', 'http://localhost', directory)).to.throw('INVALID_CONFIGURATION');
    expect(() => controller.configure('..', options.origin, directory)).to.throw('INVALID_CONFIGURATION');
    expect(() => controller.configure('a', options.origin, directory + '/unknown')).to.throw('ENOENT');
    const insecure = { ...options, origin: 'http://127.0.0.1' };
    await expect(client.send(insecure, packet)).to.be.rejectedWith('HTTPS_REQUIRED');
    await expect(client.watch(insecure, packet.body.id, null, () => {}, new AbortController().signal))
      .to.be.rejectedWith('HTTPS_REQUIRED');
    const plain = express().use(schema.PATH, controller.createBridge(config).router).listen(0, '127.0.0.1');
    try {
      await once(plain, 'listening');
      const response = await fetch('http://127.0.0.1:' + plain.address().port + schema.PATH + '/invalid');
      expect(response.status).to.equal(403);
      expect((await response.json()).code).to.equal('HTTPS_REQUIRED');
    } finally {
      plain.close();
    }
  });

  const runCli = async (args, input = '') => {
    const env = {
      ...process.env, RJ_FHIR_CLIENT: directory, RJ_FHIR_USER: keys.name, RJ_FHIR_COOKIE: keys.name,
      RJ_FHIR_TENANT_ID: keys.tenant, RJ_FHIR_ORIGIN: options.origin, RJ_FHIR_REPLICA: replica,
    };
    const cli = require.resolve('../../../../scripts/fhir/bridge');
    const result = promisify(execFile)(process.execPath, [cli, ...args], { env, timeout: 5000 });
    result.child.stdin.end(input);
    return JSON.parse((await result).stdout);
  };

  it('rejects untrusted local files before opening an HTTP request', async function() {
    this.timeout(15000);
    const file = path.join(directory, 'untrusted.json');
    const attempts = sinon.spy();
    server.on('request', attempts);
    try {
      const altered = structuredClone(packet);
      altered.body.changes[0].box = null;
      for (const [command, input] of [
        ['push', altered],
        ['push', { ...packet, body: { ...packet.body, extra: 'private' } }],
        ['source', { version: 1, dataSet, orgUnit, period, extra: 'private' }],
      ]) {
        await expect(runCli([command, '-'], JSON.stringify(input))).to.be.rejectedWith('operation unconfirmed');
      }
      fs.writeFileSync(file, JSON.stringify(packet));
      await expect(runCli(['push', file])).to.be.rejectedWith('operation unconfirmed');
      const oversized = JSON.stringify(packet) + ' '.repeat(192 * 1024);
      await expect(runCli(['push', '-'], oversized)).to.be.rejectedWith('operation unconfirmed');
      expect(attempts.callCount).to.equal(0);
      expect(docs.size).to.equal(0);
    } finally {
      server.off('request', attempts);
    }
  });

  it('denies unmapped, inactive and mixed-facility exports before reading any clinical totals', async () => {
    const filter = { version: 1, dataSet, period, orgUnit };
    const source = () => client.request(options, '/source', filter);
    const user = { name: keys.name, facility_id: ['one'] };
    const settings = sinon.stub(auth, 'getUserSettings').resolves({ ...user, inactive: true });
    const query = sinon.stub(db.medic, 'query').resolves({ rows: [] });
    await expect(source()).to.be.rejectedWith('403');
    expect(query.callCount).to.equal(0);
    settings.resolves(user);
    await expect(source()).to.be.rejectedWith('403');
    query.resolves({ rows: [{ doc: { _id: 'one', dhis: { orgUnit, dataSet: 'Other000001' } } }] });
    await expect(source()).to.be.rejectedWith('403');
    query.resolves({ rows: ['one', 'two'].map(_id => ({ doc: { _id, dhis: [{ orgUnit, dataSet }] } })) });
    await expect(source()).to.be.rejectedWith('403');
    expect(db.sentinel.get.callCount).to.equal(0);
  });

  it('requests only a validated source filter on stdin and seals the CHT result locally', async function() {
    this.timeout(10000);
    const row = { _id: 'facility', dhis: { dataSet, orgUnit } };
    sinon.stub(auth, 'getUserSettings').resolves({ name: keys.name, facility_id: [row._id] });
    const definition = { id: 'count', dhis: { dataSet, dataElement } };
    sinon.stub(require('../../../src/config'), 'get').returns({
      dhis_data_sets: [{ id: dataSet }], tasks: { targets: { items: [definition] } },
    });
    db.sentinel.get.withArgs(SENTINEL_METADATA.TRANSITIONS_SEQ).resolves({ value: '21-ABC' });
    sinon.stub(db.medic, 'changes').resolves({ results: [], last_seq: '21-ABC' });
    sinon.stub(db.medic, 'query').resolves({ rows: [{ doc: row }] });
    const targets = [{ id: 'count', value: { total: 9 } }];
    const all = sinon.stub(db.medic, 'allDocs');
    all.onFirstCall().resolves({ rows: [{ doc: { owner: row._id, targets } }] });
    all.onSecondCall().resolves({ rows: [{ doc: row }] });
    const filter = { version: 1, dataSet, orgUnit, period };
    const sealed = await runCli(['source', '-'], JSON.stringify(filter));
    expect(docs.size).to.equal(0);
    expect(codec.verifyPacket(sealed)).to.deep.equal(sealed);
    await submit(sealed);
    expect(codec.decode(await get(), dataSet, period, 'dhis2')).to.deep.equal(data(9));
  });

  it('prepares offline, retries the same file and exports the result in either format from the CLI', async function() {
    this.timeout(15000);
    const file = path.join(directory, 'input.json');
    const outbox = path.join(directory, 'pending.json');
    const run = (...args) => runCli(args);
    fs.writeFileSync(file, JSON.stringify(data(11)));
    const prepared = await run('prepare', file);
    fs.writeFileSync(outbox, JSON.stringify(prepared));
    const push = () => runCli(['push', '-'], fs.readFileSync(outbox));
    const result = await push();
    expect(await push()).to.deep.equal(result);
    expect(await run('read', dataSet, period, 'fhir')).to.deep.equal(toFHIR(data(11)));
    expect(await run('read', dataSet, period, 'dhis2')).to.deep.equal(data(11));
    expect(await run('snapshot', dataSet, period)).to.deep.equal(await get());
    expect(JSON.parse(fs.readFileSync(outbox))).to.deep.equal(prepared);
    await expect(run('bad')).to.be.rejectedWith('operation unconfirmed');
  });
});
