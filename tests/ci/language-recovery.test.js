const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const PouchDB = require('pouchdb-core').plugin(require('pouchdb-adapter-memory'));
const { captureTranslation, restoreAll, navigationTiming } = require('../utils/language-recovery');

const id = 'messages-afr';

test('language teardown restores pre-existing content even after deletion and a retry', async t => {
  const db = new PouchDB(randomUUID(), { adapter: 'memory' });
  t.after(() => db.destroy());
  await db.put({ _id: id, generic: { title: 'original' } });
  const restore = await captureTranslation(db, id);
  await db.remove(await db.get(id));
  await restore();
  assert.deepEqual((await db.get(id)).generic, { title: 'original' });
  await db.put({ ...await db.get(id), generic: { title: 'edited' } });
  await restore();
  assert.deepEqual((await db.get(id)).generic, { title: 'original' });
});

test('language teardown removes only temporary translations and tolerates a second cleanup', async t => {
  const db = new PouchDB(randomUUID(), { adapter: 'memory' });
  t.after(() => db.destroy());
  const restore = await captureTranslation(db, id);
  await db.put({ _id: id });
  await restore();
  await restore();
  await assert.rejects(db.get(id), { status: 404 });
});

test('a failed restore never suppresses independent cleanup or leaks the navigation URL', async () => {
  let called = 0;
  await assert.rejects(restoreAll([() => {
    throw new Error('unavailable');
  }, () => called++]), globalThis.AggregateError);
  assert.equal(called, 1);
  assert.deepEqual(Object.keys(navigationTiming()).sort(), ['readyMs', 'requests', 'responseMs', 'slowestMs']);
});
