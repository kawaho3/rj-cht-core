'use strict';

const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const PouchDB = require('pouchdb-core').plugin(require('pouchdb-adapter-memory'));
const { randomUUID } = require('node:crypto');
const exercise = require('../../../tests/prod-foundation/contract');

// PGlite runs PostgreSQL in this process and owns a single backend. Serialize client leases
// to keep each BEGIN/COMMIT pair on that backend. CI also runs the same suite on real pooled sockets.
class EmbeddedPool {
  constructor() {
    this.db = new PGlite();
    this.queue = Promise.resolve();
  }

  on(event, handler) {
    if (event === 'error') {
      this.db.waitReady.catch(handler);
    }
  }

  async connect() {
    const previous = this.queue;
    let release;
    this.queue = new Promise(resolve => {
      release = resolve;
    });
    await previous;
    return { release, query: this.execute.bind(this) };
  }

  async execute(sql, params) {
    const result = params ? await this.db.query(sql, params) : (await this.db.exec(sql)).at(-1);
    const rows = result.rows.map(row => {
      for (const key of Object.keys(row)) {
        if (typeof row[key] === 'bigint') {
          row[key] = String(row[key]);
        }
      }
      return row;
    });
    return { rows, rowCount: result.affectedRows ?? rows.length };
  }

  async query(sql, params) {
    const client = await this.connect();
    try {
      return await client.query(sql, params);
    } finally {
      client.release();
    }
  }

  end() {
    return this.db.close();
  }
}

exercise('Embedded PostgreSQL and PouchDB contract', () => ({
  database: new PouchDB('vault-' + randomUUID(), { adapter: 'memory' }),
  connectionString: 'postgres://localhost/embedded',
  storage: new EmbeddedPool()
}));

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
