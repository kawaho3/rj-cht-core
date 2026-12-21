'use strict';

const { Pool } = require('pg');
const logger = require('@medic/logger');
const { createProdAuthComposition } = require('../middleware/prod-auth-composition');
const { ProdCouchDbRepository } = require('../repositories/prod-couchdb-repository');
const { ProdPostgresMigrationRunner } = require('../repositories/prod-postgres-migration-runner');
const { projectPending, sweep } = require('../repositories/prod-postgres-repository');
const { TenantResilienceControls, identifier, fault } = require('./prod-runtime');

const readConfiguration = env => {
  if (!env.CHT_PROD_DATABASE_URL) {
    if (env.CHT_PROD_POLICIES || env.CHT_PROD_KEYRING) {
      throw fault(500, 'DATABASE_REQUIRED');
    }
    return null;
  }
  const secret = env.CHT_AUTH_SIGNING_SECRET;
  const pepper = env.CHT_PROD_API_KEY_PEPPER;
  let ring;
  let policies;
  try {
    ring = JSON.parse(env.CHT_PROD_KEYRING);
    policies = JSON.parse(env.CHT_PROD_POLICIES);
  } catch {
    throw fault(500, 'INVALID_PROD_CONFIG');
  }
  if (!ring?.keys || !identifier(ring.active) || !Object.hasOwn(ring.keys, ring.active) ||
    !policies || Array.isArray(policies) || typeof policies !== 'object') {
    throw fault(500, 'INVALID_PROD_CONFIG');
  }
  const secrets = [secret, pepper, ...Object.values(ring.keys)];
  if (new Set(secrets).size !== secrets.length ||
    secrets.some(key => typeof key !== 'string' || Buffer.byteLength(key) < 32)) {
    throw fault(500, 'INVALID_PROD_SECRETS');
  }
  return { secret, pepper, ring, policies, connectionString: env.CHT_PROD_DATABASE_URL };
};

const start = async (config, db, chtAuth, dir, storage) => {
  const { connectionString, secret, pepper } = config;
  const pool = storage || new Pool({ connectionString, max: 10, connectionTimeoutMillis: 5000,
    statement_timeout: 15000, idle_in_transaction_session_timeout: 15000 });
  pool.on('error', () => logger.error('Production database connection lost'));
  const vault = new ProdCouchDbRepository(db);
  const authComp = createProdAuthComposition({ repository: vault, chtAuth, pepper, getSigningSecret: () => secret });
  try {
    const client = await pool.connect();
    try {
      await new ProdPostgresMigrationRunner(client, dir).runAll();
    } finally {
      client.release();
    }
    await db.vault.info();
  } catch (err) {
    await pool.end();
    throw err;
  }
  let running;
  const timer = setInterval(() => {
    if (!running) {
      running = sweep(pool)
        .then(() => projectPending(pool, vault))
        .catch(() => logger.error('Production event projection or expiry failed. Check prod_events backlog.'))
        .finally(() => {
          running = null;
        });
    }
  }, 2000);
  timer.unref();
  const close = async () => {
    clearInterval(timer);
    await running;
    await pool.end();
  };
  return { ...config, close, authComp, pool, vault, resilience: new TenantResilienceControls(pool) };
};

let runtime;
const initialize = async () => {
  const config = readConfiguration(process.env);
  if (config) {
    runtime = await start(config, require('../db'), require('../auth'));
  }
};
const current = () => runtime;

module.exports = { readConfiguration, initialize, current, start };
