'use strict';

const crypto = require('crypto');
const zlib = require('zlib');
const { createFeatureRouter } = require('./create-feature-router');

const RTL_PREFIXES = new Set(['ar', 'he', 'fa', 'ur']);
const ALLOWED_REGIONS = new Set(['hipaa', 'gdpr', 'dpdp', 'abdm', 'global']);
const MAX_GZIPPED_BYTES = 15 * 1024;

const SPEC = {
  featureId: 'R39-F33',
  collection: 'i18n_bundles_f33',
  eventType: 'com.vitatalent.r39.full_i18n_rtl_regional_compliance_pack.v1',
  requiredFields: ['localeCode', 'regionPack', 'messages'],
  transformCreate: (body) => {
    const regionPack = String(body.regionPack).trim().toLowerCase();
    if (!ALLOWED_REGIONS.has(regionPack)) {
      const err = new Error(`Unsupported regionPack: ${regionPack}`);
      err.status = 400;
      err.code = 'INVALID_REGION_PACK';
      throw err;
    }
    if (!body.messages || typeof body.messages !== 'object' || Array.isArray(body.messages)) {
      const err = new Error('messages must be a key-value JSON object');
      err.status = 400;
      err.code = 'INVALID_MESSAGES_MAP';
      throw err;
    }
    const serialized = JSON.stringify(body.messages);
    const gzipped = zlib.gzipSync(Buffer.from(serialized, 'utf8'), { level: 9 });
    if (gzipped.length > MAX_GZIPPED_BYTES) {
      const err = new Error(`Gzipped locale bundle exceeds 15KB SLA (${gzipped.length} bytes)`);
      err.status = 413;
      err.code = 'BUNDLE_TOO_LARGE';
      throw err;
    }
    const localeCode = String(body.localeCode).trim();
    const langPrefix = localeCode.split('-')[0].toLowerCase();
    const direction = RTL_PREFIXES.has(langPrefix) ? 'rtl' : 'ltr';
    const bundleSha256 = crypto.createHash('sha256').update(serialized).digest('hex');
    return {
      localeCode,
      direction,
      regionPack,
      messageCount: Object.keys(body.messages).length,
      gzippedBytes: gzipped.length,
      bundleSha256,
      status: 'published'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'deprecated').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
