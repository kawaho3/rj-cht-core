'use strict';

const assert = require('node:assert/strict');
const { createDatabases, EmbeddedPool } = require('../../../tests/prod-foundation/embedded');
const exercise = require('../../../tests/prod-foundation/contract');

exercise('Embedded PostgreSQL and PouchDB contract', createDatabases);

describe('Embedded SQL client lifecycle', () => {
  it('releases the connection after a failed query', async () => {
    const pool = new EmbeddedPool();
    try {
      await assert.rejects(pool.query('SELECT 1/0'), /division by zero/);
      assert.equal((await pool.query('SELECT 3 AS count')).rows[0].count, 3);
    } finally {
      await pool.end();
    }
  }).timeout(15000);
});
