'use strict';

const { expect } = require('chai');
const express = require('express');
const { signBearerToken } = require('../../src/middleware/fail-closed-auth-guard');
const { createProdAuthComposition } = require('../../src/middleware/prod-auth-composition');
const http = require('http');
const { ProdCouchDbRepository } = require('../../src/repositories/prod-couchdb-repository');
const { TenantResilienceControls, verifyCloudEvent } = require('../../src/services/prod-runtime');
const { createRouter, SPEC } = require('../../src/routes/prod/digital-informed-consent');

const TEST_SIGNING_SECRET = 'pr80-unit-signing-secret-at-least-32-chars-001';
const TEST_ENCRYPTION_KEY = 'pr80-unit-encrypt-secret-at-least-32-chars-001';

const createStubDb = () => {
  const docs = new Map();
  return {
    get: async id => {
      if (!docs.has(id)) {
        const err = new Error('not_found');
        err.status = 404;
        throw err;
      }
      return JSON.parse(JSON.stringify(docs.get(id)));
    },
    put: async doc => {
      const existing = docs.get(doc._id);
      if (existing && doc._rev && existing._rev !== doc._rev) {
        const err = new Error('conflict');
        err.status = 409;
        throw err;
      }
      const nextRev = existing ? `${Number(existing._rev.split('-')[0]) + 1}-ok` : '1-ok';
      const saved = Object.assign({}, doc, { _rev: nextRev });
      docs.set(doc._id, JSON.parse(JSON.stringify(saved)));
      return { ok: true, id: doc._id, rev: nextRev };
    },
    allDocs: async opts => {
      const rows = [];
      for (const [id, doc] of docs.entries()) {
        if (opts.startkey && id < opts.startkey) {
          continue;
        }
        if (opts.endkey && id > opts.endkey) {
          continue;
        }
        rows.push({ id, doc: JSON.parse(JSON.stringify(doc)) });
      }
      return { rows };
    },
  };
};

const signBearer = (tenantId, actorId, roles) => `Bearer ${signBearerToken({
  tenantId,
  actorId,
  roles,
  permissions: ['*'],
  exp: Date.now() + 60000,
}, TEST_SIGNING_SECRET)}`;

const reqJson = (port, method, reqPath, headers = {}, body = null) => new Promise((resolve, reject) => {
  const data = body ? JSON.stringify(body) : null;
  const req = http.request({
    hostname: '127.0.0.1',
    port,
    path: reqPath,
    method,
    headers: Object.assign(
      data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {},
      headers
    ),
  }, res => {
    let raw = '';
    res.on('data', chunk => {
      raw += chunk;
    });
    res.on('end', () => {
      let parsed = null;
      try {
        parsed = raw ? JSON.parse(raw) : null;
      } catch {
        parsed = raw;
      }
      resolve({ status: res.statusCode, body: parsed });
    });
  });
  req.on('error', reject);
  if (data) {
    req.write(data);
  }
  req.end();
});

describe('R39-F64 isolated feature route (digital-informed-consent)', () => {
  let server;
  let port;
  let authHeader;
  const mountPath = '/api/v2/prod/digital-informed-consent';

  before(done => {
    const medic = createStubDb();
    const medicLogs = createStubDb();
    const repository = new ProdCouchDbRepository({ medic, medicLogs });
    const resilience = new TenantResilienceControls({
      maxTokens: 50,
      refillMs: 60000,
      maxFailures: 5,
      windowMs: 30000,
    });
    const app = express();
    app.use(express.json());
    const authComp = createProdAuthComposition({
      repository,
      chtAuth: { getUserCtx: async () => null },
      getSigningSecret: () => TEST_SIGNING_SECRET,
      getEncryptionKey: () => TEST_ENCRYPTION_KEY,
    });
    app.use(mountPath, createRouter({
      repository,
      authComp,
      resilience,
    }));
    authHeader = { Authorization: signBearer('tenant-alpha', 'clinician-1', ['clinician']) };
    server = app.listen(0, '127.0.0.1', () => {
      port = server.address().port;
      done();
    });
  });

  after(done => {
    server.close(done);
  });

  it('rejects unauthenticated requests with 401 fail-closed', async () => {
    const res = await reqJson(port, 'GET', mountPath);
    expect(res.status).to.equal(401);
  });

  it('supports metadata, validation 400, CRUD, 409 lock, ledger, and CloudEvents', async () => {
    const meta = await reqJson(port, 'GET', `${mountPath}/metadata`, authHeader);
    expect(meta.status).to.equal(200);
    expect(meta.body.featureId).to.equal(SPEC.featureId);

    const bad = await reqJson(port, 'POST', mountPath, authHeader, {});
    expect(bad.status).to.equal(400);

    const validPayload = JSON.parse([
      '{"trialId":"trial-maternal-2026","participantRef":"pat-8841","consentTextHash":"',
      'a3f190c8e7b24011d9f4a21c8e7b2401","participantSignature":"sig_pat_offline_01","w',
      'itnessId":"wit-chw-19","witnessSignature":"sig_wit_offline_01","offlineCapturedA',
      't":"2026-12-19T06:30:00.000Z"}',
    ].join(''));
    const created = await reqJson(
      port,
      'POST',
      mountPath,
      Object.assign({ 'Idempotency-Key': 'R39-F64-idem-1' }, authHeader),
      validPayload
    );
    expect(created.status).to.equal(201);
    expect(created.body.item.resourceId).to.be.a('string');
    expect(verifyCloudEvent(created.body.cloudEvent, TEST_SIGNING_SECRET)).to.equal(true);

    const fetched = await reqJson(port, 'GET', `${mountPath}/${created.body.item.resourceId}`, authHeader);
    expect(fetched.status).to.equal(200);

    const conflict = await reqJson(port, 'PUT', `${mountPath}/${created.body.item.resourceId}`, authHeader, {
      expectedVersion: 99,
      status: 'verified',
    });
    expect(conflict.status).to.equal(409);

    const updated = await reqJson(port, 'PUT', `${mountPath}/${created.body.item.resourceId}`, authHeader, {
      expectedVersion: 1,
      status: 'verified',
    });
    expect(updated.status).to.equal(200);

    const ledger = await reqJson(port, 'GET', `${mountPath}/ledger`, authHeader);
    expect(ledger.status).to.equal(200);
    const entries = ledger.body.entries || ledger.body.items || [];
    expect(entries.length).to.be.greaterThan(0);

    const del = await reqJson(port, 'DELETE', `${mountPath}/${created.body.item.resourceId}`, authHeader);
    expect(del.status).to.equal(200);
  });
});
