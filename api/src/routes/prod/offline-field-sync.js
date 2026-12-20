'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const SPEC = {
  featureId: 'R39-F01',
  slug: 'offline-field-sync',
  collection: 'offline_field_sync_f01',
  docType: 'prod_offline_field_sync_f01',
  eventType: 'org.cht.prod.offline_field_sync.recorded',
  aliasPath: '/api/v2/offline-field-sync',
  requiredFields: ['chwId', 'checkpointSeq', 'downloadedDocs'],
  transformCreate: (body, ctx) => {
    const checkpointSeq = Number(body.checkpointSeq);
    const downloadedDocs = Number(body.downloadedDocs);
    const syncDurationMs = Number(body.syncDurationMs || 1000);
    if (!Number.isInteger(checkpointSeq) || checkpointSeq < 0) {
      const err = new Error('checkpointSeq must be a non-negative integer');
      err.statusCode = 400;
      err.errorCode = 'INVALID_CHECKPOINT_SEQ';
      throw err;
    }
    if (!Number.isInteger(downloadedDocs) || downloadedDocs < 0) {
      const err = new Error('downloadedDocs must be a non-negative integer');
      err.statusCode = 400;
      err.errorCode = 'INVALID_DOWNLOAD_COUNT';
      throw err;
    }
    const checkpointDigest = crypto
      .createHash('sha256')
      .update(`${ctx.tenantId}:${body.chwId}:${checkpointSeq}:${downloadedDocs}`)
      .digest('hex');
    return {
      chwId: String(body.chwId).trim(),
      checkpointSeq,
      downloadedDocs,
      resumedFromOffline: body.resumedFromOffline === true,
      syncDurationMs,
      checkpointDigest,
      status: 'synced',
    };
  },
  transformUpdate: body => ({
    status: String(body.status || 'resumed').trim(),
  }),
};

const createRouter = deps => createFeatureRouter(SPEC, deps);

module.exports = {
  SPEC,
  createRouter,
};
