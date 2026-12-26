'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const SPEC = {
  featureId: 'R39-F34',
  collection: 'mobile_sync_cursors_f34',
  eventType: 'com.vitatalent.r39.offline_first_responsive_pwa_push_alerts.v1',
  requiredFields: ['deviceId', 'lastSeq', 'pushEndpoint'],
  transformCreate: (body) => {
    const lastSeq = Number(body.lastSeq);
    if (!Number.isInteger(lastSeq) || lastSeq < 0) {
      const err = new Error('lastSeq must be a non-negative integer');
      err.status = 400;
      err.code = 'INVALID_SYNC_SEQ';
      throw err;
    }
    const pushEndpoint = String(body.pushEndpoint).trim();
    if (!pushEndpoint.startsWith('https://')) {
      const err = new Error('Web Push endpoint must use HTTPS');
      err.status = 400;
      err.code = 'INSECURE_PUSH_ENDPOINT';
      throw err;
    }
    const pwaScore = Number(body.pwaScore ?? 95);
    const pushEndpointSha256 = crypto.createHash('sha256').update(pushEndpoint).digest('hex');
    return {
      deviceId: String(body.deviceId).trim(),
      lastSeq,
      pendingMutations: Math.max(0, Number(body.pendingMutations || 0)),
      pushEndpointSha256,
      pwaScore,
      slaMet: pwaScore >= 95,
      status: 'synced'
    };
  },
  transformUpdate: (body) => ({
    lastSeq: Math.max(0, Number(body.lastSeq || 0)),
    status: String(body.status || 'checkpointed').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
