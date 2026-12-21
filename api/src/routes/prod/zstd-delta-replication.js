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
  featureId: 'R39-F42',
  collection: 'zstd_delta_sessions_f42',
  eventType: 'com.vitatalent.r39.zstd_resumable_binary_delta_replication.v1',
  requiredFields: ['streamId', 'rawBytes', 'compressedBytes', 'byteOffset', 'chunkSizeBytes'],
  transformCreate: (body) => {
    const streamId = String(body.streamId).trim();
    const rawBytes = Number(body.rawBytes);
    const compressedBytes = Number(body.compressedBytes);
    const byteOffset = Number(body.byteOffset);
    const chunkSizeBytes = Number(body.chunkSizeBytes);

    if (!Number.isInteger(rawBytes) || rawBytes <= 0) {
      throw httpError(400, 'INVALID_RAW_BYTES', 'rawBytes must be a positive integer');
    }
    if (!Number.isInteger(compressedBytes) || compressedBytes <= 0) {
      throw httpError(400, 'INVALID_COMPRESSED_BYTES', 'compressedBytes must be a positive integer');
    }
    if (!Number.isInteger(byteOffset) || byteOffset < 0 || byteOffset > compressedBytes) {
      throw httpError(400, 'INVALID_BYTE_OFFSET', 'byteOffset must be between 0 and compressedBytes');
    }
    if (!Number.isInteger(chunkSizeBytes) || chunkSizeBytes < 1024 || chunkSizeBytes > 4194304) {
      throw httpError(
        400,
        'INVALID_CHUNK_SIZE',
        'chunkSizeBytes must be between 1024 and 4194304 bytes'
      );
    }
    if (body.e2eeVerified === false) {
      throw httpError(
        403,
        'E2EE_REQUIRED',
        'Zstd resumable delta stream requires TLS 1.3 and E2EE verification'
      );
    }

    const savingsPct = Number((((rawBytes - compressedBytes) / rawBytes) * 100).toFixed(2));
    const remainingBytes = compressedBytes - byteOffset;
    const resumeCursor = `zstd:${streamId}:${byteOffset}`;
    const chunkChecksum = crypto
      .createHash('sha256')
      .update(`${streamId}:${rawBytes}:${compressedBytes}:${byteOffset}:${chunkSizeBytes}`)
      .digest('hex');

    return {
      streamId,
      codec: 'zstd',
      rawBytes,
      compressedBytes,
      byteOffset,
      remainingBytes,
      chunkSizeBytes,
      savingsPct,
      kpiMet: savingsPct >= 75,
      e2eeVerified: true,
      resumeCursor,
      chunkChecksum,
      status: remainingBytes === 0 ? 'completed' : 'streaming'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'resumed').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
