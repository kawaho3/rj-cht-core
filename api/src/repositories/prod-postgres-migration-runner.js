'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_MIGRATIONS_DIR = path.resolve(__dirname, '../../migrations');

const listProdMigrationFiles = (migrationsDir = DEFAULT_MIGRATIONS_DIR) => {
  return fs
    .readdirSync(migrationsDir)
    .filter((f) => /^\d+_prod_batch_\d+_.+\.sql$/.test(f))
    .sort();
};

const validateMigrationSql = (filename, sql) => {
  const issues = [];
  if (!/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS/i.test(sql)) {
    issues.push(`${filename}: missing CREATE TABLE IF NOT EXISTS`);
  }
  if (!/PRIMARY\s+KEY\s*\(\s*tenant_id\s*,/i.test(sql)) {
    issues.push(`${filename}: missing composite PRIMARY KEY (tenant_id, ...)`);
  }
  if (!/deleted_at\s+TIMESTAMPTZ/i.test(sql)) {
    issues.push(`${filename}: missing deleted_at TIMESTAMPTZ tombstone column`);
  }
  if (!/version\s+INTEGER/i.test(sql)) {
    issues.push(`${filename}: missing version INTEGER optimistic lock column`);
  }
  return issues;
};

class ProdPostgresMigrationRunner {
  constructor(pgClient, migrationsDir = DEFAULT_MIGRATIONS_DIR) {
    if (!pgClient || typeof pgClient.query !== 'function') {
      throw new Error('Live PostgreSQL client with query(sql, params) is required');
    }
    this.pgClient = pgClient;
    this.migrationsDir = migrationsDir;
  }

  async ensureTrackingTable() {
    await this.pgClient.query(`
      CREATE TABLE IF NOT EXISTS prod_schema_migrations (
        filename TEXT PRIMARY KEY,
        checksum_sha256 TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
  }

  async runAll() {
    await this.ensureTrackingTable();
    const files = listProdMigrationFiles(this.migrationsDir);
    const applied = [];

    for (const filename of files) {
      const fullPath = path.join(this.migrationsDir, filename);
      const sql = fs.readFileSync(fullPath, 'utf8');
      const issues = validateMigrationSql(filename, sql);
      if (issues.length > 0) {
        const err = new Error(`Migration validation failed: ${issues.join('; ')}`);
        err.code = 'INVALID_MIGRATION_SQL';
        throw err;
      }
      const checksum = crypto.createHash('sha256').update(sql).digest('hex');
      const existing = await this.pgClient.query(
        'SELECT checksum_sha256 FROM prod_schema_migrations WHERE filename = $1',
        [filename]
      );
      if (existing && Array.isArray(existing.rows) && existing.rows.length > 0) {
        continue;
      }
      await this.pgClient.query('BEGIN');
      try {
        await this.pgClient.query(sql);
        await this.pgClient.query(
          'INSERT INTO prod_schema_migrations (filename, checksum_sha256) VALUES ($1, $2)',
          [filename, checksum]
        );
        await this.pgClient.query('COMMIT');
        applied.push({ filename, checksum });
      } catch (err) {
        await this.pgClient.query('ROLLBACK');
        throw err;
      }
    }

    return { totalFiles: files.length, newlyApplied: applied };
  }
}

module.exports = {
  DEFAULT_MIGRATIONS_DIR,
  listProdMigrationFiles,
  validateMigrationSql,
  ProdPostgresMigrationRunner
};
