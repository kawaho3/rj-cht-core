'use strict';

const crypto = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');
const featureContext = new AsyncLocalStorage();

const fault = (status, code, retryAfterSec) => Object.assign(new Error(code), { status, code, retryAfterSec });

const identifier = value => typeof value === 'string' && /^[a-zA-Z0-9_@.-]{1,128}$/.test(value) &&
  value !== '.' && value !== '..';

const validateSchema = (body, requiredFields) => {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
    requiredFields.some(k => !Object.hasOwn(body, k) || body[k] === null || body[k] === undefined ||
      (typeof body[k] === 'string' && !body[k].trim()))) {
    throw fault(400, 'VALIDATION_ERROR');
  }
};

// JSON values only. Bind hashes to content, independent of wire or JSONB key order.
const canonical = (value, depth = 0) => {
  if (depth > 32 || value === undefined || (typeof value === 'number' && !Number.isFinite(value))) {
    throw fault(400, 'INVALID_JSON');
  }
  if (Array.isArray(value)) {
    return '[' + value.map(item => canonical(item, depth + 1)).join(',') + ']';
  }
  if (value && typeof value === 'object') {
    const pairs = Object.keys(value).sort().map(key => {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) {
        throw fault(400, 'INVALID_PROPERTY');
      }
      return JSON.stringify(key) + ':' + canonical(value[key], depth + 1);
    });
    return '{' + pairs.join(',') + '}';
  }
  return JSON.stringify(value);
};

const digest = value => crypto.createHash('sha256').update(canonical(value)).digest('hex');

const derive = (secret, tenant, purpose) => {
  if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32 || !identifier(tenant)) {
    throw fault(500, 'KEY_CONFIGURATION');
  }
  return crypto.hkdfSync('sha256', secret, tenant, 'cht/prod/v1/' + purpose, 32);
};

const keyContext = (ring, tenantId, collection, resourceId) => {
  const { active, keys } = ring;
  if (!identifier(active) || !identifier(collection) || !identifier(resourceId) || !Object.hasOwn(keys, active)) {
    throw fault(500, 'KEY_CONFIGURATION');
  }
  return { tenantId, collection, resourceId, active, keys };
};

const material = (ctx, kid) => {
  if (!identifier(kid) || !Object.hasOwn(ctx.keys, kid)) {
    throw fault(500, 'KEY_UNAVAILABLE');
  }
  return {
    key: derive(ctx.keys[kid], ctx.tenantId, 'aes-gcm/' + kid),
    aad: Buffer.from(canonical([ctx.tenantId, ctx.collection, ctx.resourceId, kid]))
  };
};

// Existing modules use the same transform argument for createHmac and encryptField.
// Expose only a scoped, derived MAC key. Keep the keyring out of the feature module.
const withFeatureKey = (ctx, transform) => {
  const purpose = 'feature/' + ctx.active + '/' + ctx.collection + '/' + ctx.resourceId;
  const key = Buffer.from(derive(ctx.keys[ctx.active], ctx.tenantId, purpose)).toString('base64url');
  return featureContext.run({ ctx, key }, () => transform(key));
};

const encryptField = (plaintext, context) => {
  const scoped = featureContext.getStore();
  const ctx = scoped && scoped.key === context ? scoped.ctx : context;
  if (!ctx || typeof ctx !== 'object') {
    throw fault(500, 'KEY_CONTEXT_REQUIRED');
  }
  const kid = ctx.active;
  const { key, aad } = material(ctx, kid);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  return { kid, ciphertext: encrypted.toString('base64'), iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64') };
};

const decryptField = (envelope, ctx) => {
  const { key, aad } = material(ctx, envelope.kid);
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  if (iv.length !== 12 || tag.length !== 16) {
    throw fault(500, 'INVALID_ENVELOPE');
  }
  const cipher = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  cipher.setAAD(aad);
  cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(Buffer.from(envelope.ciphertext, 'base64')), cipher.final()]).toString();
};

const source = (tenant, feature) => 'urn:vitatalent:r39:' + tenant + ':' + feature.toLowerCase();
const sign = (event, secret, tenant) => crypto.createHmac('sha256', derive(secret, tenant, 'events'))
  .update(canonical(event)).digest('hex');

const buildCloudEvent = (feature, tenant, type, data, secret) => {
  const event = { specversion: '1.0', id: crypto.randomUUID(), source: source(tenant, feature),
    type, time: new Date().toISOString(), data };
  return { ...event, signatureHmacSha256: sign(event, secret, tenant) };
};

const verifyCloudEvent = (event, secret, tenant, feature) => {
  if (!event || typeof event.signatureHmacSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(event.signatureHmacSha256)) {
    return false;
  }
  const { signatureHmacSha256, ...unsigned } = event;
  const parts = typeof event.source === 'string' && event.source.split(':');
  if (!parts || parts.length !== 5 || !identifier(parts[3]) || !identifier(parts[4]) ||
    event.source !== source(tenant || parts[3], feature || parts[4]) || event.specversion !== '1.0') {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(signatureHmacSha256, 'hex'),
    Buffer.from(sign(unsigned, secret, parts[3]), 'hex'));
};

// Serialize only the current tenant's short counter transaction. Use database time across all replicas.
class TenantResilienceControls {
  constructor(pool, { maxTokens = 120, refillMs = 60000, maxFailures = 5, windowMs = 30000 } = {}) {
    if (!pool || ![maxTokens, refillMs, maxFailures, windowMs].every(x => Number.isSafeInteger(x) && x > 0)) {
      throw fault(500, 'INVALID_LIMITS');
    }
    Object.assign(this, { pool, maxTokens, refillMs, maxFailures, windowMs });
  }

  async record(tenant, kind, duration, limit, add) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [kind + ':' + tenant]);
      const { rows: [row] } = await client.query(
        'SELECT count(*) AS total, ceil(extract(epoch FROM min(expires_at)-clock_timestamp())) AS retry ' +
        'FROM prod_windows WHERE tenant_id=$1 AND kind=$2 AND expires_at>clock_timestamp()', [tenant, kind]
      );
      const full = Number(row.total) >= limit;
      if (add && !full) {
        await client.query(
          "INSERT INTO prod_windows VALUES ($1,$2,clock_timestamp()+$3*interval '1 millisecond')",
          [tenant, kind, duration]
        );
      }
      await client.query('COMMIT');
      return { full, retry: Math.max(1, Number(row.retry)) };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async consumeRateToken(tenant) {
    const state = await this.record(tenant, 'requests', this.refillMs, this.maxTokens, true);
    if (state.full) {
      throw fault(429, 'RATE_LIMITED', state.retry);
    }
  }

  recordFailure(tenant) {
    return this.record(tenant, 'failures', this.windowMs, this.maxFailures, true);
  }

  async isCircuitOpen(tenant) {
    return (await this.record(tenant, 'failures', this.windowMs, this.maxFailures, false)).full;
  }

  async assertCircuitClosed(tenant) {
    const state = await this.record(tenant, 'failures', this.windowMs, this.maxFailures, false);
    if (state.full) {
      throw fault(503, 'CIRCUIT_OPEN', state.retry);
    }
  }
}

module.exports = {
  withFeatureKey, canonical, digest, fault, identifier, validateSchema, keyContext, encryptField, decryptField,
  buildCloudEvent, verifyCloudEvent, TenantResilienceControls };
