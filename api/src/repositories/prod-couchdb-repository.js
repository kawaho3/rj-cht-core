'use strict';

const crypto = require('crypto');

const makeDocId = (tenantId, collection, resourceId) => `prod::${tenantId}::${collection}::${resourceId}`;
const makeIdemId = (tenantId, key) => `prod::${tenantId}::idem::${key}`;
const makeApiKeyId = (keyHash) => `prod::apikey::${keyHash}`;

class ProdCouchDbRepository {
  constructor(dbHandle) {
    if (!dbHandle || !dbHandle.medic || !dbHandle.medicLogs) {
      throw new Error('Live CouchDB/PouchDB db handle (db.medic, db.medicLogs) is required');
    }
    this.db = dbHandle;
  }

  async lookupApiKeyByHash(keyHash) {
    try {
      const doc = await this.db.medic.get(makeApiKeyId(keyHash));
      return doc && doc.type === 'prod_api_key' ? doc : null;
    } catch (err) {
      if (err && (err.status === 404 || err.name === 'not_found')) {
        return null;
      }
      throw err;
    }
  }

  async getIdempotencyRecord(tenantId, key) {
    try {
      return await this.db.medic.get(makeIdemId(tenantId, key));
    } catch (err) {
      if (err && (err.status === 404 || err.name === 'not_found')) {
        return null;
      }
      throw err;
    }
  }

  async saveIdempotencyRecord(tenantId, key, routeKey, statusCode, responseBody) {
    const doc = {
      _id: makeIdemId(tenantId, key),
      type: 'prod_idempotency',
      tenantId,
      routeKey,
      statusCode,
      responseBody,
      createdAt: new Date().toISOString()
    };
    await this.db.medic.put(doc);
    return doc;
  }

  async appendUsageLedger(entry) {
    const ledgerId = crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex');
    const doc = {
      _id: `prod::ledger::${entry.tenantId}::${ledgerId}`,
      type: 'prod_usage_ledger',
      ledgerId,
      tenantId: entry.tenantId,
      featureId: entry.featureId,
      actorId: entry.actorId,
      units: Math.max(0, Number(entry.units || 1)),
      eventType: entry.eventType,
      createdAt: new Date().toISOString()
    };
    await this.db.medicLogs.put(doc);
    return doc;
  }

  async listUsageLedger(tenantId, featureId) {
    const prefix = `prod::ledger::${tenantId}::`;
    const res = await this.db.medicLogs.allDocs({
      include_docs: true,
      startkey: prefix,
      endkey: `${prefix}\ufff0`
    });
    const rows = Array.isArray(res && res.rows) ? res.rows : [];
    return rows
      .map(r => r.doc)
      .filter(doc => doc && doc.tenantId === tenantId && (!featureId || doc.featureId === featureId));
  }

  async createResource(tenantId, collection, resourceId, data) {
    const id = makeDocId(tenantId, collection, resourceId);
    let existing = null;
    try {
      existing = await this.db.medic.get(id);
    } catch (err) {
      if (!err || (err.status !== 404 && err.name !== 'not_found')) {
        throw err;
      }
    }
    if (existing) {
      const conflictErr = new Error(
        existing.deletedAt
          ? 'Resource was deleted and cannot be resurrected with the same ID'
          : 'Resource already exists'
      );
      conflictErr.status = 409;
      conflictErr.code = existing.deletedAt ? 'TOMBSTONE_CONFLICT' : 'ALREADY_EXISTS';
      throw conflictErr;
    }

    const doc = {
      _id: id,
      type: `prod_${collection}`,
      tenantId,
      resourceId,
      version: 1,
      deletedAt: null,
      ...data,
      updatedAt: new Date().toISOString()
    };
    const putRes = await this.db.medic.put(doc);
    return { ...doc, _rev: putRes.rev || doc._rev };
  }

  async getResource(tenantId, collection, resourceId) {
    const id = makeDocId(tenantId, collection, resourceId);
    try {
      const doc = await this.db.medic.get(id);
      if (!doc || doc.tenantId !== tenantId || doc.deletedAt) {
        return null;
      }
      return doc;
    } catch (err) {
      if (err && (err.status === 404 || err.name === 'not_found')) {
        return null;
      }
      throw err;
    }
  }

  async listResources(tenantId, collection) {
    const prefix = `prod::${tenantId}::${collection}::`;
    const res = await this.db.medic.allDocs({
      include_docs: true,
      startkey: prefix,
      endkey: `${prefix}\ufff0`
    });
    const rows = Array.isArray(res && res.rows) ? res.rows : [];
    return rows
      .map(r => r.doc)
      .filter(doc => doc && doc.tenantId === tenantId && !doc.deletedAt);
  }

  async updateResource(tenantId, collection, resourceId, expectedVersion, patch) {
    const existing = await this.getResource(tenantId, collection, resourceId);
    if (!existing) {
      const err = new Error('Resource not found');
      err.status = 404;
      err.code = 'NOT_FOUND';
      throw err;
    }
    if (Number(expectedVersion) !== Number(existing.version)) {
      const err = new Error(`Version conflict: expected ${expectedVersion}, actual ${existing.version}`);
      err.status = 409;
      err.code = 'VERSION_CONFLICT';
      throw err;
    }

    const updated = {
      ...existing,
      ...patch,
      tenantId,
      resourceId,
      version: existing.version + 1,
      updatedAt: new Date().toISOString()
    };
    const putRes = await this.db.medic.put(updated);
    return { ...updated, _rev: putRes.rev || updated._rev };
  }

  async softDeleteResource(tenantId, collection, resourceId) {
    const existing = await this.getResource(tenantId, collection, resourceId);
    if (!existing) {
      const err = new Error('Resource not found');
      err.status = 404;
      err.code = 'NOT_FOUND';
      throw err;
    }
    const tombstone = {
      ...existing,
      deletedAt: new Date().toISOString(),
      version: existing.version + 1,
      updatedAt: new Date().toISOString()
    };
    const putRes = await this.db.medic.put(tombstone);
    return { resourceId, deletedAt: tombstone.deletedAt, version: tombstone.version, _rev: putRes.rev };
  }
}

module.exports = {
  makeDocId,
  makeIdemId,
  makeApiKeyId,
  ProdCouchDbRepository
};
