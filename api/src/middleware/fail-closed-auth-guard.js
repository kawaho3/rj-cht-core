'use strict';

const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { RateLimiterMemory, RateLimiterRes } = require('rate-limiter-flexible');
const scrypt = promisify(crypto.scrypt);
const apiBudget = new RateLimiterMemory({ points: 30, duration: 10, keyPrefix: 'api-key' });
let activeLookups = 0;
const { identifier } = require('../services/prod-runtime');

const SPOOFABLE_HEADERS = ['x-actor-roles', 'x-actor-permissions', 'x-actor-id', 'x-tenant-id'];
const strong = key => typeof key === 'string' && Buffer.byteLength(key) >= 32;

// The deployment pepper is kept outside CouchDB. Bound the memory cost before accepting work.
const hashApiKey = (key, secret = process.env.CHT_PROD_API_KEY_PEPPER) => {
  if (!strong(secret)) {
    throw new Error('API key pepper required');
  }
  return scrypt(key, secret, 32, { N: 32768, r: 8, p: 1, maxmem: 48 * 1024 * 1024 })
    .then(derived => derived.toString('hex'));
};

const signBearerToken = (payload, secret) => {
  if (!strong(secret)) {
    throw new Error('Signing secret required');
  }
  const now = Math.floor(Date.now() / 1000);
  const token = Buffer.from(JSON.stringify({ exp: now + 900, ...payload })).toString('base64url');
  return token + '.' + crypto.createHmac('sha256', secret).update(token).digest('base64url');
};

const verifyBearerToken = (token, secret) => {
  if (!strong(secret) || typeof token !== 'string' || token.length > 4096 ||
    !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token)) {
    return null;
  }
  const [payload, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) {
    return null;
  }
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isSafeInteger(claims.exp) || claims.exp <= now || claims.exp > now + 3600 ||
      !identifier(claims.tenantId) || !identifier(claims.actorId) || !Array.isArray(claims.roles)) {
      return null;
    }
    return claims;
  } catch {
    return null;
  }
};

const apiIdentity = async (deps, req, key) => {
  if (!deps.lookupApiKeyByHash || !key || key.length > 512) {
    return null;
  }
  await apiBudget.consume(req.ips?.at(-1) || req.ip);
  if (activeLookups >= 4) {
    throw new Error('API key verifier at capacity');
  }
  activeLookups++;
  let hash;
  try {
    hash = await hashApiKey(key, deps.pepper);
  } finally {
    activeLookups--;
  }
  const record = await deps.lookupApiKeyByHash(hash);
  if (!record || record.revoked !== false || (record.expiresAt !== undefined &&
    !(Date.parse(record.expiresAt) > Date.now()))) {
    return null;
  }
  return { ...record, authMethod: 'api-key-scrypt' };
};

const bearerIdentity = (deps, req, value) => {
  const claims = value.startsWith('Bearer ') && verifyBearerToken(value.slice(7), deps.getSigningSecret());
  return claims && { ...claims, authMethod: 'bearer-hmac-sha256' };
};

const sessionIdentity = async (deps, req) => {
  const user = await deps.resolveSession?.(req);
  return user && { ...user, actorId: user.name, authMethod: 'couchdb-session' };
};

// Accept exactly one credential. Invalid or repeated credentials never trigger another method.
const resolve = (deps, req) => {
  const headers = req.headersDistinct || req.headers;
  const values = name => [headers[name]].flat().filter(value => typeof value === 'string');
  const credentials = [
    ...values('x-api-key').map(value => ({ authenticate: apiIdentity, value })),
    ...values('authorization').map(value => ({ authenticate: bearerIdentity, value })),
    ...values('cookie').flatMap(value => value.split(';'))
      .filter(part => /^\s*AuthSession=/.test(part))
      .map(value => ({ authenticate: sessionIdentity, value }))
  ];
  if (credentials.length !== 1) {
    return null;
  }
  const { authenticate, value } = credentials[0];
  return authenticate(deps, req, value);
};

const createFailClosedAuthGuard = deps => ({ requiredRoles = [] } = {}) => async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  const deny = (status, code) => res.status(status).json({ error: { code } });
  let identity;
  try {
    identity = await resolve(deps, req);
  } catch (err) {
    if (err instanceof RateLimiterRes) {
      res.set('Retry-After', String(Math.max(1, Math.ceil(err.msBeforeNext / 1000))));
      return deny(429, 'API_KEY_RATE_LIMIT');
    }
    if (err.status === 401 || err.code === 401 || err.status === 404) {
      return deny(401, 'UNAUTHENTICATED');
    }
    return deny(503, 'AUTH_UNAVAILABLE');
  }
  if (!identity || !identifier(identity.tenantId) || !identifier(identity.actorId)) {
    return deny(401, 'UNAUTHENTICATED');
  }
  const { tenantId, actorId, roles, authMethod } = identity;
  if (req.headers['x-tenant-id'] !== undefined && req.headers['x-tenant-id'] !== tenantId) {
    return deny(403, 'TENANT_HEADER_MISMATCH');
  }
  if ([req.params, req.body, req.query].some(v => v && Object.hasOwn(v, 'tenantId') && v.tenantId !== tenantId)) {
    return deny(403, 'TENANT_MISMATCH');
  }
  if (!Array.isArray(roles) || !roles.length ||
    (requiredRoles.length && !requiredRoles.some(role => roles.includes(role)))) {
    return deny(403, 'FORBIDDEN_ROLE');
  }
  for (const header of SPOOFABLE_HEADERS) {
    delete req.headers[header];
  }
  req.principal = { tenantId, actorId, roles, authMethod };
  return next();
};

module.exports = { SPOOFABLE_HEADERS, hashApiKey, signBearerToken, verifyBearerToken, createFailClosedAuthGuard };
