'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F41',
  collection: 'opfs_scale_index_f41',
  eventType: 'com.vitatalent.r39.opfs_sqlite_pouchdb_10x_scale_engine.v1',
  requiredFields: ['shardId', 'docCount', 'searchLatencyMs', 'opfsQuotaMb', 'usedMb'],
  transformCreate: (body) => {
    const shardId = String(body.shardId).trim();
    const docCount = Number(body.docCount);
    const searchLatencyMs = Number(body.searchLatencyMs);
    const opfsQuotaMb = Number(body.opfsQuotaMb);
    const usedMb = Number(body.usedMb);

    if (!Number.isInteger(docCount) || docCount < 0) {
      throw httpError(400, 'INVALID_DOC_COUNT', 'docCount must be a non-negative integer');
    }
    if (!Number.isFinite(searchLatencyMs) || searchLatencyMs <= 0) {
      throw httpError(400, 'INVALID_LATENCY', 'searchLatencyMs must be a positive number');
    }
    if (!Number.isFinite(opfsQuotaMb) || opfsQuotaMb < 16) {
      throw httpError(400, 'INVALID_OPFS_QUOTA', 'opfsQuotaMb must be at least 16 MB');
    }
    if (!Number.isFinite(usedMb) || usedMb < 0 || usedMb > opfsQuotaMb) {
      throw httpError(400, 'QUOTA_EXCEEDED', 'usedMb must be between 0 and opfsQuotaMb');
    }
    if (body.encryptionEnabled === false) {
      throw httpError(
        403,
        'DEVICE_ENCRYPTION_REQUIRED',
        'OPFS SQLite shard requires device-level encryption'
      );
    }

    const utilizationPct = Number(((usedMb / opfsQuotaMb) * 100).toFixed(2));
    const scaleTier = docCount >= 50000 ? '10x' : 'standard';
    const indexDigest = crypto
      .createHash('sha256')
      .update(`${shardId}:${docCount}:${opfsQuotaMb}:${usedMb}`)
      .digest('hex');

    return {
      shardId,
      adapter: 'opfs-wa-sqlite-pouchdb',
      docCount,
      searchLatencyMs,
      opfsQuotaMb,
      usedMb,
      utilizationPct,
      autoPruneRecommended: utilizationPct >= 80,
      scaleTier,
      encryptionEnabled: true,
      slaMet: searchLatencyMs < 120,
      indexDigest,
      status: 'active'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'compacted').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
