// Disposable localhost deployment only. Write synthetic monthly totals and exercise recovery over WSS.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const { WebSocket } = require('ws');
const { PATH } = require('../../core/fhir/fhir_r4_dhis2_interoperability_bridge_schema');
const { request, send } = require('../fhir/bridge');
const { apply, createCodec } = require('../fhir/codec');
const { toFHIR } = require('../../core/fhir/profile');

const origin = 'https://localhost:8443';
const peers = new Set();
const p95 = timings => timings.sort((a, b) => a - b)[Math.ceil(timings.length * 0.95) - 1];

const verifyBatch = (events, ack, cursor, start) => {
  assert.equal(events.length, 50, 'Missing subscriber');
  return events.map(({ frame, at }) => {
    assert.equal(frame.cursor, cursor);
    assert.equal(frame.audit_checksum, ack.audit_checksum);
    // The reference frame is also applied and decoded against the expected monthly report.
    assert.deepEqual(frame, events[0].frame, 'Subscriber delta differs');
    assert(Number.isFinite(at) && at >= start, 'Invalid delivery timing');
    return at - start;
  });
};

const measurements = (times, catchup, report = () => {}) => {
  assert.equal(times.length, 2000, 'Incomplete propagation run');
  assert.equal(catchup.length, 10, 'Incomplete reconnect run');
  assert([...times, ...catchup].every(ms => Number.isFinite(ms) && ms >= 0), 'Invalid timing');
  const propagation = p95(times);
  const reconnect = Math.max(...catchup);
  const metrics = { p95_ms: propagation, slowest_reconnect_ms: reconnect };
  report(metrics);
  assert(propagation < 45 && reconnect < 250, 'Local latency exceeded the R39-F03 budget');
  return metrics;
};

const run = async () => {
  const { RJ_FHIR_CLIENT: root, RJ_FHIR_COOKIE: cookie, RJ_FHIR_USER: name, RJ_FHIR_TENANT_ID: tenant } = process.env;
  assert.equal(tenant, 'synthetic');
  assert(cookie && name);
  const read = file => fs.readFileSync(path.join(root, file));
  const options = { ca: read('https-ca.crt'), origin, cookie };
  const codec = createCodec({ name, tenant, exporter: read('r08-exporter.key'), signer: read('r08.key') });
  const dataSet = 'S' + crypto.randomBytes(5).toString('hex');
  const period = '202604';
  const report = count => ({
    dataSet, period, dataValues: [{ dataElement: 'Ele00000001', orgUnit: 'Org00000001', value: String(count) }],
  });
  const replica = crypto.randomUUID();
  const packet = codec.prepare(toFHIR(report(0)), replica);
  const id = packet.body.id;
  const bad = structuredClone(packet);
  bad.body.changes[0].box = null;
  await assert.rejects(send(options, bad), err => err.status === 403);
  const first = await send(options, packet);
  assert.deepEqual(await send(options, packet), first);
  const initial = apply(null, await request(options, '/' + id));
  const open = since => {
    const url = 'wss://localhost:8443' + PATH + '/' + id + '/events?since=' + since;
    const ws = new WebSocket(url, { ca: options.ca, origin, headers: { cookie }, handshakeTimeout: 2000 });
    peers.add(ws);
    ws.on('close', () => peers.delete(ws));
    return ws;
  };
  const receive = async ws => {
    const [bytes, binary] = await once(ws, 'message', { signal: AbortSignal.timeout(5000) });
    assert(binary);
    return { frame: JSON.parse(bytes), at: performance.now() };
  };

  const sessions = Array.from({ length: 50 }, () => open(0));
  const snapshots = await Promise.all(sessions.map(receive));
  snapshots.forEach(({ frame }) => assert.deepEqual(frame, initial));
  let state = initial;
  const times = [];
  for (let index = 1; index <= 40; index++) {
    const updates = sessions.map(receive);
    const change = codec.prepare(report(index), replica, state);
    const start = performance.now();
    const [ack, events] = await Promise.all([send(options, change), Promise.all(updates)]);
    times.push(...verifyBatch(events, ack, index + 1, start));
    state = apply(state, events[0].frame);
    assert.deepEqual(codec.decode(state, dataSet, period, 'dhis2'), report(index));
  }
  const catchup = [];
  for (let i = 0; i < 10; i++) {
    const start = performance.now();
    const ws = open(initial.cursor);
    const { frame } = await receive(ws);
    assert.deepEqual(apply(initial, frame), state);
    catchup.push(performance.now() - start);
    ws.close();
  }
  assert.deepEqual(await request(options, '/' + id), state);
  assert.deepEqual(codec.decode(state, dataSet, period, 'fhir'), toFHIR(report(40)));
  measurements(times, catchup, metrics => console.log(JSON.stringify({
    sessions: sessions.length, updates: times.length, reconnects: catchup.length, ...metrics,
  })));
};

if (require.main === module) {
  run().catch(err => {
    console.error('Local verification failed', err.code || err.name, err.status || '');
    process.exitCode = 1;
  }).finally(() => {
    for (const peer of peers) {
      peer.terminate();
    }
  });
}

module.exports = { verifyBatch, measurements };
