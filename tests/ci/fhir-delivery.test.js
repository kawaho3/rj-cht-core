const { test } = require('node:test');
const assert = require('node:assert/strict');
const { verifyBatch, measurements } = require('../../scripts/ci/verify-fhir-bridge');

test('a subscriber with corrupt ciphertext fails even when every cursor and receipt matches', () => {
  const ack = { cursor: 2, audit_checksum: 'signed-receipt' };
  const events = Array.from({ length: 50 }, (_, index) => ({
    at: 101 + index / 10, frame: { ...ack, entries: [{ tag: 'cell', box: 'encrypted' }] },
  }));
  const delays = verifyBatch(events, ack, 2, 100);
  assert.equal(delays.length, 50);
  assert.equal(delays[40], 5);
  assert.throws(() => verifyBatch(events.slice(1), ack, 2, 100), /Missing subscriber/);
  assert.throws(() => verifyBatch(events, ack, 2, 102), /Invalid delivery timing/);
  events[49].frame.entries[0].box = 'corrupt';
  assert.throws(() => verifyBatch(events, ack, 2, 100), /Subscriber delta differs/);
});

test('delivery budgets require complete measurements and enforce both strict boundaries', () => {
  const times = Array(2000).fill(44);
  const reconnects = Array(10).fill(249);
  assert.deepEqual(measurements(times, reconnects), { p95_ms: 44, slowest_reconnect_ms: 249 });
  assert.throws(() => measurements(times.slice(1), reconnects), /Incomplete propagation/);
  assert.throws(() => measurements(times, reconnects.slice(1)), /Incomplete reconnect/);
  assert.throws(() => measurements(times, reconnects.with(9, 250)), /latency exceeded/);
  assert.throws(() => measurements(times.with(1, NaN), reconnects), /Invalid timing/);
  times.fill(45, 1899);
  assert.throws(() => measurements(times, reconnects), /latency exceeded/);
});

test('a failed latency check still reports the two numeric metrics', () => {
  const reports = [];
  const record = metrics => reports.push(metrics);
  assert.throws(() => measurements(Array(2000).fill(46), Array(10).fill(110), record), /latency exceeded/);
  assert.deepEqual(reports, [{ p95_ms: 46, slowest_reconnect_ms: 110 }]);
});
