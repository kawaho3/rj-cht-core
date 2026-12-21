const assert = require('node:assert/strict');
const test = require('node:test');
const { measure, checkPerformance } = require('../../scripts/ci/verify-field-sync');

test('receipt checks enforce the latency and throughput boundaries without rounding', () => {
  const sample = Array(512).fill(20);
  assert.equal(checkPerformance(sample, 1024).reads_per_second, 500);
  assert.throws(() => checkPerformance(sample, 1024.1), /throughput/);
  // The 487th observation is the nearest-rank p95 of 512 observations.
  sample.fill(180, 0, 25);
  assert.equal(checkPerformance(sample, 900).p95_ms, 20);
  sample.fill(180, 0, 26);
  assert.throws(() => checkPerformance(sample, 900), /latency/);
  assert.throws(() => checkPerformance([], 900), /512/);
  assert.throws(() => checkPerformance(Array(512).fill(NaN), 900), /timing/);
  assert.throws(() => checkPerformance(Array(512).fill(20), 0), /elapsed/);
});

test('a successful HTTP response with a different checkpoint fails the load test', async () => {
  const receipt = { id: 'one', status: 'completed', audit_checksum: 'first' };
  const changed = () => Promise.resolve(Response.json({ ...receipt, audit_checksum: 'different' }));
  await assert.rejects(measure(changed, receipt), /receipt changed/);
});
