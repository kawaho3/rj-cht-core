'use strict';

const crypto = require('crypto');

const CIPHER_ALG = 'aes-256-gcm';

const deriveAesKey = (envSecret) => {
  if (!envSecret || typeof envSecret !== 'string' || envSecret.length < 16) {
    const err = new Error('Validated encryption secret (>= 16 chars) is required');
    err.status = 500;
    err.code = 'CONFIG_ERROR';
    throw err;
  }
  return crypto.createHash('sha256').update(envSecret).digest();
};

const encryptField = (plaintext, envSecret) => {
  const key = deriveAesKey(envSecret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(CIPHER_ALG, key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64')
  };
};

const decryptField = (envelope, envSecret) => {
  const key = deriveAesKey(envSecret);
  const decipher = crypto.createDecipheriv(CIPHER_ALG, key, Buffer.from(envelope.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
    decipher.final()
  ]);
  return plain.toString('utf8');
};

const buildCloudEvent = (featureId, tenantId, eventType, data, signingSecret) => {
  const event = {
    specversion: '1.0',
    id: crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex'),
    source: `urn:vitatalent:r39:${tenantId}:${featureId.toLowerCase()}`,
    type: eventType,
    time: new Date().toISOString(),
    data
  };
  const sig = crypto
    .createHmac('sha256', deriveAesKey(signingSecret))
    .update(JSON.stringify(event))
    .digest('hex');
  return { ...event, signatureHmacSha256: sig };
};

const verifyCloudEvent = (cloudEvent, signingSecret) => {
  if (!cloudEvent || typeof cloudEvent !== 'object' || typeof cloudEvent.signatureHmacSha256 !== 'string') {
    return false;
  }
  const { signatureHmacSha256: providedSig, ...unsignedEvent } = cloudEvent;
  const expectedSig = crypto
    .createHmac('sha256', deriveAesKey(signingSecret))
    .update(JSON.stringify(unsignedEvent))
    .digest('hex');
  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
};

class TenantResilienceControls {
  constructor(options = {}) {
    this.maxFailures = Number(options.maxFailures || 5);
    this.windowMs = Number(options.windowMs || 30000);
    this.maxTokens = Number(options.maxTokens || 20);
    this.refillMs = Number(options.refillMs || 60000);
    this.breakers = new Map();
    this.buckets = new Map();
  }

  consumeRateToken(tenantId, nowMs = Date.now()) {
    let bucket = this.buckets.get(tenantId);
    if (!bucket || nowMs - bucket.windowStart >= this.refillMs) {
      bucket = { remaining: this.maxTokens, windowStart: nowMs };
    }
    if (bucket.remaining <= 0) {
      this.buckets.set(tenantId, bucket);
      const err = new Error('Per-tenant rate limit exceeded');
      err.status = 429;
      err.code = 'RATE_LIMITED';
      throw err;
    }
    bucket.remaining -= 1;
    this.buckets.set(tenantId, bucket);
    return bucket.remaining;
  }

  recordFailure(tenantId, nowMs = Date.now()) {
    const timestamps = (this.breakers.get(tenantId) || []).filter(t => nowMs - t <= this.windowMs);
    timestamps.push(nowMs);
    this.breakers.set(tenantId, timestamps);
    return timestamps.length >= this.maxFailures;
  }

  isCircuitOpen(tenantId, nowMs = Date.now()) {
    const timestamps = (this.breakers.get(tenantId) || []).filter(t => nowMs - t <= this.windowMs);
    this.breakers.set(tenantId, timestamps);
    return timestamps.length >= this.maxFailures;
  }

  assertCircuitClosed(tenantId, nowMs = Date.now()) {
    if (this.isCircuitOpen(tenantId, nowMs)) {
      const err = new Error('Per-tenant circuit breaker is open');
      err.status = 503;
      err.code = 'CIRCUIT_OPEN';
      err.retryAfterSec = Math.ceil(this.windowMs / 1000);
      throw err;
    }
  }
}

const validateSchema = (body, requiredFields) => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    const err = new Error('JSON object body is required');
    err.status = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }
  const missing = [];
  for (const field of requiredFields) {
    const val = body[field];
    if (val === undefined || val === null || (typeof val === 'string' && !val.trim())) {
      missing.push(field);
    }
  }
  if (missing.length > 0) {
    const err = new Error(`Missing required field(s): ${missing.join(', ')}`);
    err.status = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }
};

module.exports = {
  encryptField,
  decryptField,
  buildCloudEvent,
  verifyCloudEvent,
  TenantResilienceControls,
  validateSchema
};
