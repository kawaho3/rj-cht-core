'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { replicationTrace, waitForTrace } = require('../utils/replication-trace');

test('correlates the current request and allows one cold cache probe only before the purge read', () => {
  const id = '70d820902006';
  const probe = '200,GET,/medic-test-purged-cache/,' + id + ',';
  const read = '200,GET,/medic-test-purged-cache/purged-docs-a,' + id + ',';
  const end = '200,POST,/medic-test/_all_docs,' + id + ',';
  const other = read.replace(id, id + 'a');
  assert.deepEqual(replicationTrace([other, probe, read, end], id), [read, end]);
  assert.deepEqual(replicationTrace([read, end], id), [read, end]);
  assert.throws(() => replicationTrace([read, end], ''), /Invalid/);
  assert.throws(() => replicationTrace([probe, probe, read], id), /Repeated/);
  assert.throws(() => replicationTrace([probe, end], id), /order/);
  const write = probe.replace('GET', 'PUT');
  assert.deepEqual(replicationTrace([write, read], id), [write, read]);
});

test('uses buffered and delayed logs without leaking listeners or mutating a completed trace', async () => {
  const source = new EventEmitter();
  const records = ['request'];
  const buffered = await waitForTrace(source, records, lines => lines.length === 1);
  const pending = waitForTrace(source, records, lines => lines.includes('response'));
  records.push('response');
  source.emit('data');
  assert.deepEqual(await pending, ['request', 'response']);
  assert.deepEqual(buffered, ['request']);
  assert.deepEqual(source.eventNames(), []);
});

test('fails on timeout, stream loss or invalid traces and releases every listener', async () => {
  const source = new EventEmitter();
  const pending = waitForTrace(source, [], () => false);
  source.emit('close');
  await assert.rejects(pending, /closed/);
  await assert.rejects(waitForTrace(source, [], () => false, 10), /Incomplete/);
  await assert.rejects(waitForTrace(source, [], lines => replicationTrace(lines, 'invalid')), /Invalid/);
  const failed = waitForTrace(source, [], () => false);
  source.emit('error', new Error('stream failed'));
  await assert.rejects(failed, /stream failed/);
  assert.deepEqual(source.eventNames(), []);
});
