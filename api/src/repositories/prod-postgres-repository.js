'use strict';

const crypto = require('node:crypto');
const {
  fault, digest, canonical, keyContext, encryptField, decryptField, buildCloudEvent
} = require('../services/prod-runtime');

const transaction = async (pool, action) => {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const result = await action(db);
    await db.query('COMMIT');
    return result;
  } catch (err) {
    await db.query('ROLLBACK');
    if (err.code === '23505' || err.code === '40001' || err.code === '40P01') {
      throw fault(409, 'WRITE_CONFLICT');
    }
    throw err;
  } finally {
    db.release();
  }
};

const reserve = async (db, args, fingerprint, context) => {
  const { rows } = await db.query(
    "INSERT INTO prod_replays VALUES ($1,$2,$3,$4,NULL,now()+interval '24 hours') " +
    'ON CONFLICT (tenant_id,collection,key_hash) DO UPDATE SET fingerprint=EXCLUDED.fingerprint,' +
    'expires_at=EXCLUDED.expires_at,response=NULL WHERE prod_replays.expires_at<=now() RETURNING key_hash',
    [...args, fingerprint]
  );
  if (rows.length) {
    return null;
  }
  const { rows: [entry] } = await db.query(
    'SELECT fingerprint,response FROM prod_replays WHERE tenant_id=$1 AND collection=$2 AND key_hash=$3 FOR UPDATE',
    args
  );
  if (entry?.fingerprint !== fingerprint || !entry.response) {
    throw fault(409, 'IDEMPOTENCY_CONFLICT');
  }
  return { ...JSON.parse(decryptField(entry.response, context)), idempotentReplay: true };
};

const restore = (row, context) => {
  const item = JSON.parse(decryptField(row.payload, context));
  if (item.version !== row.version || item.status !== row.status || item.resourceId !== row.id ||
    item.tenantId !== row.tenant_id || item.deletedAt) {
    throw fault(500, 'INCONSISTENT_RECORD');
  }
  return item;
};

const page = (rows, limit, cursor, name) => ({
  [name]: rows.slice(0, limit),
  count: Math.min(rows.length, limit),
  nextCursor: rows.length > limit ? rows[limit - 1][cursor] : null
});

class ProdPostgresRepository {
  constructor({ pool, ring, secret }, spec, slug) {
    if (!/^R39-F[0-9]{2}$/.test(spec.featureId) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) {
      throw fault(500, 'BAD_FEATURE');
    }
    const table = 'prod_' + spec.featureId.toLowerCase().replace('-', '_') + '_' + slug.replaceAll('-', '_');
    if (table.length > 63) {
      throw fault(500, 'BAD_TABLE');
    }
    Object.assign(this, { pool, ring, secret, spec, table });
  }

  context(tenant, id) {
    return keyContext(this.ring, tenant, this.spec.collection, id);
  }

  async listResources(tenant, { limit, cursor }) {
    const { rows } = await this.pool.query(
      'SELECT * FROM ' + this.table + ' WHERE tenant_id=$1 AND deleted_at IS NULL AND id>$2 ORDER BY id LIMIT $3',
      [tenant, cursor, limit + 1]
    );
    return page(rows.map(row => restore(row, this.context(tenant, row.id))), limit, 'resourceId', 'items');
  }

  async listUsageLedger(tenant, { limit, cursor }) {
    const { rows } = await this.pool.query(
      'SELECT seq,event,units,created_at FROM prod_events WHERE tenant_id=$1 AND feature_id=$2 ' +
      'AND seq>$3 ORDER BY seq LIMIT $4', [tenant, this.spec.featureId, cursor || '0', limit + 1]
    );
    return page(rows, limit, 'seq', 'entries');
  }

  async getResource(tenant, id, db = this.pool, lock = false) {
    const { rows: [row] } = await db.query('SELECT * FROM ' + this.table +
      ' WHERE tenant_id=$1 AND id=$2 AND deleted_at IS NULL' + (lock ? ' FOR UPDATE' : ''), [tenant, id]);
    if (!row) {
      throw fault(404, 'NOT_FOUND');
    }
    return restore(row, this.context(tenant, id));
  }

  async mutate({ principal, method, id, body, key, transform, authorize }) {
    const { tenantId, actorId } = principal;
    const { collection, featureId, eventType } = this.spec;
    const hash = digest(key);
    const args = [tenantId, collection, hash];
    const replayContext = keyContext(this.ring, tenantId, 'replay.' + collection, hash);
    const fingerprint = digest({ actorId, method, id, body, roles: [...principal.roles].sort() });
    return transaction(this.pool, async db => {
      // Lock the grant until commit. A revoked client must not recover a cached reply either.
      const permission = { POST: 'create', PUT: 'edit', DELETE: 'remove' }[method];
      await authorize?.(principal, permission, method === 'POST' ? '*' : id, db);
      const cached = await reserve(db, args, fingerprint, replayContext);
      if (cached) {
        return cached;
      }
      const create = method === 'POST';
      const remove = method === 'DELETE';
      const resourceId = id || crypto.randomUUID();
      const context = this.context(tenantId, resourceId);
      const previous = create ? null : await this.getResource(tenantId, resourceId, db, true);
      if (previous && previous.version !== body.expectedVersion) {
        throw fault(409, 'VERSION_CONFLICT');
      }
      const patch = remove ? {} : await transform(previous, context);
      const version = previous ? previous.version + 1 : 1;
      const updatedAt = new Date().toISOString();
      const deletedAt = remove ? updatedAt : null;
      const item = { ...previous, ...patch, tenantId, resourceId, version, updatedAt, deletedAt };
      const snapshot = encryptField(canonical(item), context);
      const values = [tenantId, resourceId, item.status, snapshot];
      if (create) {
        await db.query('INSERT INTO ' + this.table +
          ' (tenant_id,id,status,payload,created_by) VALUES ($1,$2,$3,$4,$5)', [...values, actorId]);
      } else {
        const result = await db.query('UPDATE ' + this.table +
          ' SET status=$3,payload=$4,version=version+1,updated_at=now(),deleted_at=$5' +
          ' WHERE tenant_id=$1 AND id=$2 AND version=$6 AND deleted_at IS NULL',
        [...values, deletedAt, previous.version]);
        if (result.rowCount !== 1) {
          throw fault(409, 'VERSION_CONFLICT');
        }
      }
      const suffix = { POST: '', PUT: '.updated', DELETE: '.deleted' };
      const type = eventType + suffix[method];
      const data = { resourceId, version, checksum: digest(snapshot) };
      const cloudEvent = buildCloudEvent(featureId, tenantId, type, data, this.secret);
      // Allocate cursor positions in commit order within a tenant's feature stream.
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [tenantId + ':' + featureId]);
      await db.query('INSERT INTO prod_events (event_id,tenant_id,feature_id,actor_id,units,event,snapshot)' +
        ' VALUES ($1,$2,$3,$4,1,$5,$6)', [cloudEvent.id, tenantId, featureId, actorId, cloudEvent, snapshot]);
      const result = remove ? { deleted: { resourceId, version, deletedAt }, cloudEvent } : { item, cloudEvent };
      await db.query('UPDATE prod_replays SET response=$4 WHERE tenant_id=$1 AND collection=$2 AND key_hash=$3',
        [...args, encryptField(canonical(result), replayContext)]);
      return result;
    });
  }
}

// Lease work in SQL, then release the connection before making an external request.
// A lost acknowledgement is safe because the vault checks the event ID and exact encrypted content.
const projectPending = async (pool, vault) => {
  const { rows } = await pool.query(
    'WITH due AS (SELECT seq FROM prod_events WHERE delivered_at IS NULL AND next_attempt<=now()' +
    ' ORDER BY next_attempt,seq LIMIT 20 FOR UPDATE SKIP LOCKED)' +
    ' UPDATE prod_events e SET attempts=attempts+1,' +
    " next_attempt=now()+least(3600,30*power(2,least(attempts,7)))*interval '1 second'" +
    ' FROM due WHERE e.seq=due.seq RETURNING e.*'
  );
  const results = await Promise.allSettled(rows.map(async row => {
    await vault.project(row);
    await pool.query('UPDATE prod_events SET delivered_at=now() WHERE seq=$1', [row.seq]);
  }));
  if (results.some(result => result.status === 'rejected')) {
    throw fault(503, 'PROJECTION_RETRY');
  }
  return rows.length;
};

const sweep = async pool => {
  await pool.query('DELETE FROM prod_windows WHERE ctid IN ' +
    '(SELECT ctid FROM prod_windows WHERE expires_at<=now() LIMIT 10000)');
  await pool.query('DELETE FROM prod_replays WHERE ctid IN ' +
    '(SELECT ctid FROM prod_replays WHERE expires_at<=now() LIMIT 1000)');
};

module.exports = { ProdPostgresRepository, projectPending, sweep };
