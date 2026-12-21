'use strict';

const { encryptField } = require('../../services/prod-runtime');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_CODECS = new Set(['opus', 'pcm16', 'wav']);

const SPEC = {
  featureId: 'R39-F29',
  collection: 'audio_media_sessions_f29',
  eventType: 'com.vitatalent.r39.r02_multilingual_tts_r10_voice_command_mode.v1',
  requiredFields: ['locale', 'codec', 'transcript', 'ttfaMs'],
  transformCreate: (body, ctx) => {
    const codec = String(body.codec).trim().toLowerCase();
    if (!ALLOWED_CODECS.has(codec)) {
      const err = new Error(`Unsupported audio codec: ${codec}`);
      err.status = 400;
      err.code = 'INVALID_CODEC';
      throw err;
    }
    const ttfaMs = Number(body.ttfaMs);
    if (!Number.isFinite(ttfaMs) || ttfaMs <= 0) {
      const err = new Error('ttfaMs must be a positive number');
      err.status = 400;
      err.code = 'INVALID_TTFA';
      throw err;
    }
    const enc = encryptField(String(body.transcript), ctx.encryptionKey);
    return {
      locale: String(body.locale).trim(),
      codec,
      vadEnabled: body.vadEnabled !== false,
      ttfaMs,
      slaMet: ttfaMs < 220,
      transcriptCiphertext: enc.ciphertext,
      transcriptIv: enc.iv,
      transcriptTag: enc.tag,
      status: 'streamed'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'completed').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
