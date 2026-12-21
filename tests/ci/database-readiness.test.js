'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const waitForDatabase = require('../utils/wait-for-database');

const clock = () => {
  let elapsed = 0;
  return {
    now: () => elapsed,
    pause: ms => {
      elapsed += ms;
    }
  };
};

test('database recovery survives a lost quorum and a timed-out read before a valid reply', async () => {
  const timer = clock();
  const responses = [
    Object.assign(new Error('nodedown'), { status: 500 }),
    new DOMException('Read timed out', 'TimeoutError')
  ];
  const info = await waitForDatabase(({ path, signal }) => {
    assert.equal(path, '/');
    assert.ok(signal instanceof AbortSignal);
    if (responses.length) {
      return Promise.reject(responses.shift());
    }
    return Promise.resolve({ db_name: 'medic-test', doc_count: 7 });
  }, timer);
  assert.equal(timer.now(), 1000);
  assert.deepEqual(info, { db_name: 'medic-test', doc_count: 7 });
});

test('authorization, cancellation and unexpected failures stop the first database probe', async () => {
  for (const err of [Object.assign(new Error('denied'), { status: 403 }),
    new DOMException('Cancelled', 'AbortError'), new SyntaxError('Invalid reply')]) {
    const timer = clock();
    await assert.rejects(waitForDatabase(() => Promise.reject(err), timer), e => e === err);
    assert.equal(timer.now(), 0);
  }
});

test('a persistent database outage fails at the deadline and preserves the final cause', async () => {
  const timer = clock();
  const unavailable = Object.assign(new Error('unavailable'), { status: 503 });
  await assert.rejects(waitForDatabase(() => Promise.reject(unavailable), timer),
    err => err.cause === unavailable && /30 seconds/.test(err.message));
  assert.equal(timer.now(), 30000);
});
