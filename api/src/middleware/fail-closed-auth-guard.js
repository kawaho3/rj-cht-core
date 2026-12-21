'use strict';

const crypto = require('node:crypto');
const { identifier } = require('../services/prod-runtime');

const SPOOFABLE_HEADERS = ['x-actor-roles', 'x-actor-permissions', 'x-actor-id', 'x-tenant-id'];
const strong = key => typeof key === 'string' && Buffer.byteLength(key) >= 32;

// Lookup by a keyed digest. A leaked database does not provide a raw credential or offline verifier.
const hashApiKey = (key, secret = process.env.CHT_PROD_API_KEY_PEPPER) => {
  if (!strong(secret)) {
    throw new Error('API key pepper required');
  }
  return crypto.createHmac('sha256', secret).update(key).digest('hex');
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

const resolve = async (deps, req) => {
  const headers = req.headers;
  if (headers['x-api-key'] !== undefined) {
    const key = headers['x-api-key'];
    if (!deps.lookupApiKeyByHash || !key || key.length > 512 || headers.authorization) {
      return null;
    }
    const record = await deps.lookupApiKeyByHash(hashApiKey(key, deps.pepper));
    if (!record || record.revoked || (record.expiresAt !== undefined &&
      !(Date.parse(record.expiresAt) > Date.now()))) {
      return null;
    }
    return { ...record, authMethod: 'api-key-hmac-sha256' };
  }
  if (headers.authorization !== undefined) {
    const claims = headers.authorization.startsWith('Bearer ') &&
      verifyBearerToken(headers.authorization.slice(7), deps.getSigningSecret());
    return claims && { ...claims, authMethod: 'bearer-hmac-sha256' };
  }
  if (!headers.cookie || !deps.resolveSession) {
    return null;
  }
  const user = await deps.resolveSession(req);
  return user && { ...user, actorId: user.name, authMethod: 'couchdb-session' };
};

const createFailClosedAuthGuard = deps => ({ requiredRoles = [] } = {}) => async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  const deny = (status, code) => res.status(status).json({ error: { code } });
  let identity;
  try {
    identity = await resolve(deps, req);
  } catch (err) {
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
