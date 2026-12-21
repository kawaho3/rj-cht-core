'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const MAX_CONCURRENT_EDITORS = 25;

const SPEC = {
  featureId: 'R39-F22',
  collection: 'crdt_snapshots_f22',
  eventType: 'com.vitatalent.r39.r11_crdt_multiplayer_co_editing_presence.v1',
  requiredFields: ['roomId', 'stateVectorClock', 'activeEditors', 'deltaB64'],
  transformCreate: (body) => {
    const stateVectorClock = Number(body.stateVectorClock);
    const activeEditors = Number(body.activeEditors);
    if (!Number.isInteger(stateVectorClock) || stateVectorClock < 0) {
      const err = new Error('stateVectorClock must be a non-negative integer');
      err.status = 400;
      err.code = 'INVALID_STATE_VECTOR';
      throw err;
    }
    if (!Number.isInteger(activeEditors) || activeEditors < 1 || activeEditors > MAX_CONCURRENT_EDITORS) {
      const err = new Error(`activeEditors must be between 1 and ${MAX_CONCURRENT_EDITORS}`);
      err.status = 400;
      err.code = 'EDITOR_LIMIT_EXCEEDED';
      throw err;
    }
    const snapshotSha256 = crypto
      .createHash('sha256')
      .update(String(body.deltaB64))
      .digest('hex');
    return {
      roomId: String(body.roomId).trim(),
      stateVectorClock,
      activeEditors,
      snapshotSha256,
      status: 'synced'
    };
  },
  transformUpdate: (body) => ({
    stateVectorClock: Math.max(0, Number(body.stateVectorClock || 0)),
    status: String(body.status || 'compacted').trim()
  })
};

module.exports = {
  SPEC,
  MAX_CONCURRENT_EDITORS,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
