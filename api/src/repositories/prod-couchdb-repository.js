'use strict';

const { digest, fault } = require('../services/prod-runtime');

const makeApiKeyId = hash => 'prod::apikey::' + hash;

// Only the private CHT vault is accessible to the projector. Never copy credentials or clinical
// records to a replicating database. The SQL ledger is the durable source of delivery work.
class ProdCouchDbRepository {
  constructor(db) {
    if (!db?.vault) {
      throw new Error('Private vault required');
    }
    this.vault = db.vault;
  }

  async lookupApiKeyByHash(hash) {
    try {
      const doc = await this.vault.get(makeApiKeyId(hash));
      return doc.type === 'prod_api_key' && doc.revoked === false ? doc : null;
    } catch (err) {
      if (err.status === 404) {
        return null;
      }
      throw err;
    }
  }

  async project(row) {
    const doc = {
      _id: 'prod::event::' + row.event_id,
      type: 'prod_event',
      tenant_id: row.tenant_id,
      feature_id: row.feature_id,
      event: row.event,
      snapshot: row.snapshot
    };
    try {
      const receipt = await this.vault.put(doc);
      if (!receipt.ok || receipt.id !== doc._id || !receipt.rev) {
        throw fault(503, 'VAULT_RECEIPT');
      }
    } catch (err) {
      if (err.status !== 409) {
        throw err;
      }
      const current = await this.vault.get(doc._id);
      delete current._rev;
      if (digest(doc) !== digest(current)) {
        throw fault(409, 'VAULT_CONFLICT');
      }
    }
  }
}

module.exports = { makeApiKeyId, ProdCouchDbRepository };
