'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DEFAULT_MIGRATIONS_DIR = path.resolve(__dirname, '../../migrations');
const featureFile = /^\d+_(r39_f\d{2}_[a-z0-9_]+)\.sql$/;
const listProdMigrationFiles = (dir = DEFAULT_MIGRATIONS_DIR) => fs
  .readdirSync(dir)
  .filter(name => name === '000_prod_foundation.sql' || featureFile.test(name)).sort();

const validateMigrationSql = (name, sql) => {
  const issues = [];
  if (name === '000_prod_foundation.sql') {
    return /CREATE TABLE IF NOT EXISTS prod_events/.test(sql) ? [] : ['Missing event ledger'];
  }
  const table = featureFile.exec(name);
  if (!table || table[1].length > 58 || !sql.includes('CREATE TABLE IF NOT EXISTS prod_' + table[1] + ' (')) {
    issues.push('Table name does not match feature migration');
  }
  for (const pattern of [/PRIMARY\s+KEY\s*\(\s*tenant_id\s*,\s*id\s*\)/i, /deleted_at\s+TIMESTAMPTZ/i,
    /version\s+INTEGER/i, /payload\s+JSONB/i, /created_by\s+TEXT/i, /updated_at\s+TIMESTAMPTZ/i]) {
    if (!pattern.test(sql)) {
      issues.push(name + ' missing ' + pattern);
    }
  }
  return issues;
};

class ProdPostgresMigrationRunner {
  constructor(client, dir = DEFAULT_MIGRATIONS_DIR) {
    this.client = client;
    this.dir = dir;
  }

  async runAll() {
    const db = this.client;
    const files = listProdMigrationFiles(this.dir);
    const newlyApplied = [];
    await db.query('BEGIN');
    try {
      await db.query('SELECT pg_advisory_xact_lock(390080)');
      await db.query('CREATE TABLE IF NOT EXISTS prod_schema_migrations (filename TEXT PRIMARY KEY,' +
        ' checksum_sha256 TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())');
      for (const filename of files) {
        const sql = fs.readFileSync(path.join(this.dir, filename), 'utf8');
        const issues = validateMigrationSql(filename, sql);
        if (issues.length) {
          throw new Error(issues.join(', '));
        }
        const checksum = crypto.createHash('sha256').update(sql).digest('hex');
        const { rows: [applied] } = await db.query(
          'SELECT checksum_sha256 FROM prod_schema_migrations WHERE filename=$1', [filename]
        );
        if (applied && applied.checksum_sha256 !== checksum) {
          throw new Error('Migration checksum changed for ' + filename);
        }
        if (!applied) {
          await db.query(sql);
          await db.query('INSERT INTO prod_schema_migrations (filename,checksum_sha256) VALUES ($1,$2)',
            [filename, checksum]);
          newlyApplied.push({ filename, checksum });
        }
      }
      await db.query('COMMIT');
      return { totalFiles: files.length, newlyApplied };
    } catch (err) {
      await db.query('ROLLBACK');
      throw err;
    }
  }
}

module.exports = { DEFAULT_MIGRATIONS_DIR, listProdMigrationFiles, validateMigrationSql, ProdPostgresMigrationRunner };
