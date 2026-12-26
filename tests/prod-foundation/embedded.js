'use strict';

const { PGlite } = require('@electric-sql/pglite');
const PouchDB = require('pouchdb-core').plugin(require('pouchdb-adapter-memory'));
const { randomUUID } = require('node:crypto');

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

const createDatabases = () => ({
  database: new PouchDB('vault-' + randomUUID(), { adapter: 'memory' }),
  connectionString: 'postgres://localhost/embedded',
  storage: new EmbeddedPool()
});

module.exports = { createDatabases, EmbeddedPool };
