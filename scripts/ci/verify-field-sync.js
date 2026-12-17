// Run only against a disposable local stack with synthetic offline accounts.
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { EVENT } = require('../../core/offline-first/offline_first_chw_field_sync_hardening_schema');
const { verifyManifest } = require('../../webapp/src/js/bootstrapper/field-sync');

const base = 'http://127.0.0.1:8080';
const endpoint = base + '/api/v2/rj_cht_core/offline-first-chw-field-sync-hardening';
const request = (url, options) => fetch(url, { signal: AbortSignal.timeout(10000), redirect: 'error', ...options });

const session = async (name, password) => {
  assert(name && password, 'Provide a local test account');
  const res = await request(base + '/_session', { method: 'POST', body: new URLSearchParams({ name, password }) });
  assert.equal(res.status, 200, 'Sign in with a local offline CHW account');
  const cookie = res.headers.getSetCookie().find(value => value.startsWith('AuthSession='));
  assert(cookie, 'Expected a CouchDB session');
  return { cookie: cookie.split(';')[0] };
};

const checkPerformance = (timings, elapsed) => {
  assert.equal(timings.length, 512, 'Expected 512 receipt reads');
  assert(Number.isFinite(elapsed) && elapsed > 0, 'Invalid elapsed time');
  assert(timings.every(value => Number.isFinite(value) && value >= 0), 'Invalid receipt timing');
  const p95 = timings.toSorted((a, b) => a - b)[Math.ceil(timings.length * 0.95) - 1];
  const throughput = timings.length * 1000 / elapsed;
  assert(p95 < 180, 'Receipt p95 latency must be below 180 ms. Measured ' + p95.toFixed(3) + ' ms');
  assert(throughput >= 500, 'Receipt throughput must be at least 500 reads/s. Measured ' + throughput.toFixed(2));
  return { reads: timings.length, p95_ms: Number(p95.toFixed(2)), reads_per_second: Math.floor(throughput) };
};

const measure = async (read, expected) => {
  const timings = [];
  const start = performance.now();
  const worker = async () => {
    for (let i = 0; i < 32; i++) {
      const before = performance.now();
      const response = await read();
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), expected, 'Field sync receipt changed during measurement');
      timings.push(performance.now() - before);
    }
  };
  await Promise.all(Array.from({ length: 16 }, worker));
  return checkPerformance(timings, performance.now() - start);
};

const run = async () => {
  const { RJ_FIELD_SYNC_USER, RJ_FIELD_SYNC_PASSWORD, RJ_OTHER_USER, RJ_OTHER_PASSWORD } = process.env;
  const headers = await session(RJ_FIELD_SYNC_USER, RJ_FIELD_SYNC_PASSWORD);
  const other = await session(RJ_OTHER_USER, RJ_OTHER_PASSWORD);
  const ids = await request(base + '/api/v1/replication/get-ids', { headers });
  assert.equal(ids.status, 200);
  const response = await ids.json();
  const { field_sync, doc_ids_revs } = response;
  assert(field_sync, 'Enable field sync and assign a facility');
  assert.deepEqual(await verifyManifest(response), field_sync, 'The device must accept the issued manifest');
  const { key, payload } = field_sync;
  assert.equal(payload.documents, doc_ids_revs.length);
  const post = (auth, body = payload) => request(endpoint, {
    method: 'POST', headers: { ...auth, 'Idempotency-Key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const accepted = await Promise.all([post(headers), post(headers)]);
  const results = await Promise.all(accepted.map(async response => {
    assert([200, 202].includes(response.status), 'Checkpoint submission failed with ' + response.status);
    return await response.json();
  }));
  assert.equal(results[0].id, results[1].id);
  const url = endpoint + '/' + results[0].id;
  const events = await request(url + '/events', { headers });
  assert.equal(events.status, 200);
  const stream = await events.text();
  assert.equal(stream.split('event: ' + EVENT).length, 5);
  const history = stream.split('\n').filter(line => line.startsWith('data: ')).map(line => JSON.parse(line.slice(6)));
  assert.deepEqual(history.map(event => event.index), [1, 2, 3, 4]);
  assert(history.every(event => event.id === results[0].id && event.version === 1));
  const job = await (await request(url, { headers })).json();
  assert.equal(job.completed_steps, 3);
  assert.equal(job.audit_checksum, history.at(-1).audit_checksum);
  assert(['completed', 'refresh_required'].includes(job.status));
  assert.equal((await (await post(headers)).json()).audit_checksum, job.audit_checksum);
  assert.equal((await request(url + '/events', { headers: { ...headers, 'Last-Event-ID': '4' } })).status, 204);
  assert.equal((await request(url, { headers: other })).status, 404);
  assert.equal((await request(url + '/events', { headers: other })).status, 404);
  assert.equal((await post(other)).status, 409);
  assert.equal((await post(headers, { ...payload, version: 2 })).status, 400);
  assert.equal((await request(url)).status, 401);
  console.log(JSON.stringify({ status: job.status, documents: payload.documents, transitions: 4,
    replay: true, isolated: true }));
  const read = () => request(url, { headers });
  console.log(JSON.stringify(await measure(read, job)));
};

if (require.main === module) {
  run().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { measure, checkPerformance };
