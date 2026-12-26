'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const PouchDB = require('pouchdb-core').plugin(require('pouchdb-adapter-memory'));
const { verifyReload, withOfflineNetwork } = require('../utils/replication-recovery');

const fixture = async t => {
  const db = new PouchDB(randomUUID(), { adapter: 'memory' });
  t.after(() => db.destroy());
  const id = 'facility';
  await db.put({ _id: id, type: 'clinic' });
  return { db, id };
};

test('offline reload checks the same local document after the app becomes ready', async t => {
  const { db, id } = await fixture(t);
  const events = [];
  await withOfflineNetwork(state => events.push(state), () => verifyReload({
    id,
    load: key => {
      events.push('read');
      return db.get(key);
    },
    refresh: () => events.push('reload'),
    ready: () => events.push('ready')
  }));
  assert.deepEqual(events, ['offline', 'read', 'reload', 'ready', 'read', 'online']);
});

test('reload rejects a missing or rewritten local checkpoint', async t => {
  const { db, id } = await fixture(t);
  const reload = {
    id,
    load: key => db.get(key),
    refresh: async () => db.put({ ...await db.get(id), type: 'other' }),
    ready: () => db.info()
  };
  await assert.rejects(verifyReload(reload), /checkpoint changed/);
  await assert.rejects(verifyReload({ ...reload, load: () => ({ _id: id }) }), /Missing local/);
});

test('a failed offline reload restores connectivity and propagates the failure', async () => {
  const events = [];
  const error = new Error('reload failed');
  await assert.rejects(withOfflineNetwork(state => events.push(state), () => Promise.reject(error)), error);
  assert.deepEqual(events, ['offline', 'online']);
});
