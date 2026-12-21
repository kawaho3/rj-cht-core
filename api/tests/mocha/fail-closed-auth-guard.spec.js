'use strict';

const { expect } = require('chai');
const express = require('express');
const http = require('http');
const {
  hashApiKey,
  signBearerToken,
  createFailClosedAuthGuard
} = require('../../src/middleware/fail-closed-auth-guard');

const requestJson = (server, method, path, headers = {}, body = null) => new Promise((resolve, reject) => {
  const addr = server.address();
  const payload = body ? JSON.stringify(body) : null;
  const reqHeaders = { ...headers };
  if (payload) {
    reqHeaders['content-type'] = 'application/json';
    reqHeaders['content-length'] = Buffer.byteLength(payload);
  }
  const req = http.request({ hostname: '127.0.0.1', port: addr.port, path, method, headers: reqHeaders }, res => {
    let raw = '';
    res.on('data', c => {
      raw += c;
    });
    res.on('end', () => {
      resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(raw) });
    });
  });
  req.on('error', reject);
  if (payload) {
    req.write(payload);
  }
  req.end();
});

describe('Fail-Closed Auth, Tenant Isolation & RBAC Guard', function() {
  // Exercise the production scrypt parameters even on CPU-constrained runners.
  this.timeout(30000);
  const TEST_SECRET = 'test-validated-env-secret-32chars!!';
  const RAW_API_KEY = 'cht_live_key_alpha_999';
  let validDigest;
  let emptyRoleDigest;
  before(async () => {
    validDigest = await hashApiKey(RAW_API_KEY, TEST_SECRET);
    emptyRoleDigest = await hashApiKey('empty_role_key', TEST_SECRET);
  });
  let server;

  beforeEach(done => {
    const keyTable = new Map([
      [validDigest, { tenantId: 'tenant-a', actorId: 'svc-a', roles: ['clinician'], revoked: false }],
      [emptyRoleDigest,
        { tenantId: 'tenant-a', actorId: 'norole', roles: [], revoked: false }]
    ]);

    const guard = createFailClosedAuthGuard({
      pepper: TEST_SECRET,
      lookupApiKeyByHash: (hash) => keyTable.get(hash) || null,
      resolveSession: (req) => {
        if (req.headers.cookie === 'AuthSession=valid-session') {
          return { name: 'chw-maria', tenantId: 'tenant-a', roles: ['admin'] };
        }
        throw new Error('invalid session');
      },
      getSigningSecret: () => TEST_SECRET
    });

    const app = express();
    app.use(require('../../src/middleware/request-budget'));
    app.use(express.json());
    app.post('/protected', guard({ requiredRoles: ['clinician', 'admin'] }), (req, res) => {
      res.status(200).json({ principal: req.principal });
    });
    server = app.listen(0, done);
  });

  afterEach(done => {
    server.close(done);
  });

  it('rejects missing credentials and spoofed-only identity headers with 401 and no-store', async () => {
    const res = await requestJson(server, 'POST', '/protected', {
      'x-tenant-id': 'tenant-a',
      'x-actor-id': 'spoofed-admin',
      'x-actor-roles': 'admin',
      'x-actor-permissions': 'all'
    });
    expect(res.status).to.equal(401);
    expect(res.body.error.code).to.equal('UNAUTHENTICATED');
    expect(res.headers['cache-control']).to.equal('no-store');
  });

  it('authenticates valid scrypt API key, HMAC Bearer token, and verified session cookie', async () => {
    const byKey = await requestJson(server, 'POST', '/protected', { 'x-api-key': RAW_API_KEY });
    expect(byKey.status).to.equal(200);
    expect(byKey.body.principal.authMethod).to.equal('api-key-scrypt');

    const token = signBearerToken({ tenantId: 'tenant-a', actorId: 'doc-1', roles: ['clinician'] }, TEST_SECRET);
    const byBearer = await requestJson(server, 'POST', '/protected', { authorization: `Bearer ${token}` });
    expect(byBearer.status).to.equal(200);
    expect(byBearer.body.principal.authMethod).to.equal('bearer-hmac-sha256');

    const byCookie = await requestJson(server, 'POST', '/protected', { cookie: 'AuthSession=valid-session' });
    expect(byCookie.status).to.equal(200);
    expect(byCookie.body.principal.authMethod).to.equal('couchdb-session');
  });

  it('rejects conflicting and repeated credentials without falling back to a session', async () => {
    const cookie = 'AuthSession=valid-session';
    const api = { 'x-api-key': RAW_API_KEY };
    for (const headers of [{ ...api, cookie }, { ...api, authorization: 'Bearer invalid' },
      { authorization: 'Bearer invalid', cookie }, { cookie: cookie + '; ' + cookie },
      { 'x-api-key': [RAW_API_KEY, RAW_API_KEY] }]) {
      const response = await requestJson(server, 'POST', '/protected', headers);
      expect(response.status).to.equal(401);
    }
    const response = await requestJson(server, 'POST', '/protected', { ...api, cookie: 'lang=en' });
    expect(response.status).to.equal(200);
    expect(await hashApiKey(RAW_API_KEY, TEST_SECRET + 'new')).not.to.equal(validDigest);
  });

  it('rejects cross-tenant mismatch, empty roles, insufficient roles, and expired tokens', async () => {
    const headerMismatch = await requestJson(
      server,
      'POST',
      '/protected',
      { 'x-api-key': RAW_API_KEY, 'x-tenant-id': 'tenant-b' }
    );
    expect(headerMismatch.status).to.equal(403);
    expect(headerMismatch.body.error.code).to.equal('TENANT_HEADER_MISMATCH');

    const bodyMismatch = await requestJson(
      server,
      'POST',
      '/protected',
      { 'x-api-key': RAW_API_KEY },
      { tenantId: 'tenant-b' }
    );
    expect(bodyMismatch.status).to.equal(403);
    expect(bodyMismatch.body.error.code).to.equal('TENANT_MISMATCH');

    const emptyRoles = await requestJson(server, 'POST', '/protected', { 'x-api-key': 'empty_role_key' });
    expect(emptyRoles.status).to.equal(403);
    expect(emptyRoles.body.error.code).to.equal('FORBIDDEN_ROLE');

    const lowRoleToken = signBearerToken({ tenantId: 'tenant-a', actorId: 'viewer-1', roles: ['viewer'] }, TEST_SECRET);
    const lowRole = await requestJson(server, 'POST', '/protected', { authorization: `Bearer ${lowRoleToken}` });
    expect(lowRole.status).to.equal(403);

    const expiredToken = signBearerToken(
      { tenantId: 'tenant-a', actorId: 'doc-1', roles: ['clinician'], exp: 1 },
      TEST_SECRET
    );
    const expired = await requestJson(server, 'POST', '/protected', { authorization: `Bearer ${expiredToken}` });
    expect(expired.status).to.equal(401);
  });
});
