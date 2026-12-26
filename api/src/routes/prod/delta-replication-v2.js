'use strict';

const zlib = require('zlib');
const { createFeatureRouter } = require('./create-feature-router');

const SPEC = {
  featureId: 'R39-F08',
  collection: 'delta_replication_f08',
  eventType: 'com.vitatalent.r39.low_bandwidth_delta_replication_v2.v1',
  requiredFields: ['payloadJson'],
  transformCreate: (body) => {
    const rawBuf = Buffer.from(JSON.stringify(body.payloadJson), 'utf8');
    const wireBuf = zlib.gzipSync(rawBuf, { level: 9 });
    return {
      codec: 'gzip-delta-v2',
      rawBytes: rawBuf.length,
      wireBytes: wireBuf.length,
      ackedOffset: 0,
      completed: false
    };
  },
  transformUpdate: (body) => ({
    ackedOffset: Math.max(0, Number(body.ackedOffset || 0)),
    completed: Boolean(body.completed)
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
