const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { saveBrowserLogs, getLogEntries } = require('../utils/browser-logs');

test('BiDi captures early CSP errors and shares one subscription across log destinations', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-logs-'));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const file = path.join(dir, 'console.log');
  let subscriptions = 0;
  const driver = Object.assign(new EventEmitter(), {
    isBidi: true,
    sessionId: 'first',
    sessionSubscribe: ({ events }) => {
      assert.deepEqual(events, ['log.entryAdded']);
      subscriptions++;
      return Promise.resolve();
    },
    url: () => {
      driver.emit('log.entryAdded', { level: 'error', text: 'Refused to execute inline script' });
      driver.emit('log.entryAdded', { level: 'info', text: 'ignored' });
      return Promise.resolve();
    }
  });
  await saveBrowserLogs(['error'], file, driver);
  await saveBrowserLogs(['error'], undefined, driver);
  assert.equal(subscriptions, 1);
  assert.equal(fs.readFileSync(file, 'utf8').trim().split('\n').length, 2);
  const entries = await getLogEntries(driver);
  assert.equal(entries.length, 1);
  assert.match(entries[0], /Refused to execute inline script/);
  driver.sessionId = 'second';
  await assert.rejects(getLogEntries(driver), /not started/);
});

test('classic log capture drains late entries and rejects unavailable logging', async () => {
  const batches = [[], [{ level: 'WARNING', message: 'late warning' }]];
  const driver = { isBidi: false, sessionId: 'classic',
    url: () => Promise.resolve(), getLogs: () => Promise.resolve(batches.shift()) };
  await saveBrowserLogs(['warning'], undefined, driver);
  assert.deepEqual(await getLogEntries(driver), ['[warning] browser late warning\n']);
  const unavailable = Object.assign(new EventEmitter(), { isBidi: true,
    sessionSubscribe: () => Promise.reject(new Error('no log access')) });
  await assert.rejects(saveBrowserLogs(['error'], undefined, unavailable), /no log access/);
  assert.equal(unavailable.listenerCount('log.entryAdded'), 0);
});
