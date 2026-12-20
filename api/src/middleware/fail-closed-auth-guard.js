'use strict';

const crypto = require('crypto');

const SPOOFABLE_HEADERS = [
  'x-actor-roles',
  'x-actor-permissions',
  'x-actor-id'
];

const hashApiKey = (rawKey) => crypto.createHash('sha256').update(String(rawKey)).digest('hex');

const signBearerToken = (payload, signingSecret) => {
  if (!signingSecret || typeof signingSecret !== 'string' || signingSecret.length < 16) {
    throw new Error('Validated signingSecret (>= 16 chars) is required');
  }
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', signingSecret).update(encodedPayload).digest('base64url');
  return `${encodedPayload}.${sig}`;
};

const verifyBearerToken = (token, signingSecret) => {
  if (!token || !signingSecret || typeof token !== 'string' || !token.includes('.')) {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }
  const [encodedPayload, providedSig] = parts;
  const expectedSig = crypto.createHmac('sha256', signingSecret).update(encodedPayload).digest('base64url');
  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return null;
  }
  try {
    const claims = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
    if (claims.exp && Date.now() >= Number(claims.exp) * 1000) {
      return null;
    }
    if (!claims.tenantId || !claims.actorId || !Array.isArray(claims.roles)) {
      return null;
    }
    return claims;
  } catch {
    return null;
  }
};

const failClosedJson = (res, status, code, message) => {
  res.set('Cache-Control', 'no-store');
  return res.status(status).json({ error: { code, message } });
};

const createFailClosedAuthGuard = (deps = {}) => {
  const lookupApiKeyByHash = typeof deps.lookupApiKeyByHash === 'function' ? deps.lookupApiKeyByHash : null;
  const resolveSession = typeof deps.resolveSession === 'function' ? deps.resolveSession : null;
  const getSigningSecret = typeof deps.getSigningSecret === 'function'
    ? deps.getSigningSecret
    : () => process.env.CHT_AUTH_SIGNING_SECRET || '';

  return (options = {}) => {
    const requiredRoles = Array.isArray(options.requiredRoles) ? options.requiredRoles : [];

    return async (req, res, next) => {
      res.set('Cache-Control', 'no-store');
      const headers = req.headers || {};

      let principal = null;

      // 1. Verified API Key via DB SHA-256 lookupHash
      const apiKey = typeof headers['x-api-key'] === 'string' ? headers['x-api-key'].trim() : '';
      if (apiKey && lookupApiKeyByHash) {
        const keyHash = hashApiKey(apiKey);
        const keyRecord = await lookupApiKeyByHash(keyHash);
        if (keyRecord && !keyRecord.revoked && keyRecord.tenantId && keyRecord.actorId) {
          principal = {
            tenantId: keyRecord.tenantId,
            actorId: keyRecord.actorId,
            roles: Array.isArray(keyRecord.roles) ? keyRecord.roles : [],
            authMethod: 'api-key-sha256'
          };
        }
      }

      // 2. Cryptographically verified Bearer HMAC-SHA256 token (validated env secret)
      if (!principal && typeof headers.authorization === 'string' && headers.authorization.startsWith('Bearer ')) {
        const token = headers.authorization.slice(7).trim();
        const secret = getSigningSecret();
        const claims = verifyBearerToken(token, secret);
        if (claims) {
          principal = {
            tenantId: claims.tenantId,
            actorId: claims.actorId,
            roles: claims.roles,
            authMethod: 'bearer-hmac-sha256'
          };
        }
      }

      // 3. Verified CouchDB session cookie via real auth resolver
      if (!principal && headers.cookie && resolveSession) {
        try {
          const userCtx = await resolveSession(req);
          if (userCtx && userCtx.name && userCtx.tenantId) {
            principal = {
              tenantId: userCtx.tenantId,
              actorId: userCtx.name,
              roles: Array.isArray(userCtx.roles) ? userCtx.roles : [],
              authMethod: 'couchdb-session'
            };
          }
        } catch {
          principal = null;
        }
      }

      // Never trust raw spoofable headers without real server-side credentials
      if (!principal) {
        return failClosedJson(res, 401, 'UNAUTHENTICATED', 'Valid server-verified credentials are required');
      }

      // Reject cross-tenant header mismatch
      const claimedTenantHeader = typeof headers['x-tenant-id'] === 'string' ? headers['x-tenant-id'].trim() : '';
      if (claimedTenantHeader && claimedTenantHeader !== principal.tenantId) {
        return failClosedJson(res, 403, 'TENANT_HEADER_MISMATCH', 'x-tenant-id does not match authenticated tenant');
      }

      // Reject cross-tenant body/param mismatch
      const requestedTenant = (req.params && req.params.tenantId) || (req.body && req.body.tenantId);
      if (requestedTenant && requestedTenant !== principal.tenantId) {
        return failClosedJson(res, 403, 'TENANT_MISMATCH', 'Cross-tenant access denied');
      }

      // Enforce non-empty roles and required RBAC role tier
      if (!Array.isArray(principal.roles) || principal.roles.length === 0) {
        return failClosedJson(res, 403, 'FORBIDDEN_ROLE', 'Authenticated principal has no assigned roles');
      }
      if (requiredRoles.length > 0 && !requiredRoles.some(r => principal.roles.includes(r))) {
        return failClosedJson(res, 403, 'FORBIDDEN_ROLE', 'Insufficient role privileges');
      }

      // Strip spoofable headers from downstream handlers
      for (const h of SPOOFABLE_HEADERS) {
        delete req.headers[h];
      }

      req.principal = principal;
      return next();
    };
  };
};

module.exports = {
  SPOOFABLE_HEADERS,
  hashApiKey,
  signBearerToken,
  verifyBearerToken,
  createFailClosedAuthGuard
};
