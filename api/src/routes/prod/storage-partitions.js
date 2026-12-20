'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const computeTenantPartitionBucket = (tenantId, partitionCount) => {
  const digest = crypto.createHash('sha256').update(String(tenantId)).digest();
  return digest.readUInt32BE(0) % partitionCount;
};

const SPEC = {
  featureId: 'R39-F17',
  collection: 'storage_partitions_f17',
  eventType: 'com.vitatalent.r39.postgres_object_store_partitioning_backup.v1',
  requiredFields: ['tableName', 'partitionCount', 'retentionDays', 'backupPayload'],
  transformCreate: (body, ctx) => {
    const partitionCount = Number(body.partitionCount);
    const retentionDays = Number(body.retentionDays);
    if (!Number.isInteger(partitionCount) || partitionCount < 1 || partitionCount > 1024) {
      const err = new Error('partitionCount must be an integer between 1 and 1024');
      err.status = 400;
      err.code = 'INVALID_PARTITION_COUNT';
      throw err;
    }
    if (!Number.isInteger(retentionDays) || retentionDays < 7) {
      const err = new Error('retentionDays must be at least 7 days');
      err.status = 400;
      err.code = 'INVALID_RETENTION';
      throw err;
    }
    const partitionBucket = computeTenantPartitionBucket(ctx.tenantId, partitionCount);
    const backupChecksumSha256 = crypto
      .createHash('sha256')
      .update(String(body.backupPayload))
      .digest('hex');
    return {
      tableName: String(body.tableName).trim(),
      partitionCount,
      partitionBucket,
      retentionDays,
      backupChecksumSha256,
      status: 'active'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'backup_verified').trim()
  })
};

module.exports = {
  SPEC,
  computeTenantPartitionBucket,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
