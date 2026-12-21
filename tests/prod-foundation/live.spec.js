'use strict';

const PouchDB = require('pouchdb-core').plugin(require('pouchdb-adapter-http'));
const { randomUUID: unique } = require('node:crypto');
const exercise = require('./contract');

const { Client } = require('pg');

exercise('PostgreSQL and CouchDB lifecycle', async () => {
  const couch = new URL(process.env.CHT_PROD_TEST_COUCH_URL);
  const postgres = new URL(process.env.CHT_PROD_DATABASE_URL);
  if (![couch, postgres].every(x => ['127.0.0.1', 'localhost'].includes(x.hostname))) {
    throw new Error('Use disposable loopback databases only');
  }
  const database = new PouchDB(couch.origin.replace('://', '://' + couch.username + ':' + couch.password + '@') +
    '/test-vault-' + unique());
  // Keep DDL and failure injection away from any pre-existing application schema.
  const name = 'test_' + unique().replaceAll('-', '');
  const client = new Client({ connectionString: postgres.href });
  await client.connect();
  try {
    await client.query('CREATE SCHEMA ' + name);
  } catch (err) {
    await client.end();
    throw err;
  }
  postgres.searchParams.set('options', '-c search_path=' + name);
  const cleanup = async () => {
    try {
      await client.query('DROP SCHEMA ' + name + ' CASCADE');
    } finally {
      await client.end();
    }
  };
  return { database, connectionString: postgres.href, cleanup };
});
