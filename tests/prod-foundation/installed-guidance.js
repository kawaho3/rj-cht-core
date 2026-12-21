'use strict';

const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const express = require('express');
const { start } = require('../../api/src/services/prod-foundation');
const { registerProdRoutes } = require('../../api/src/routes/prod/register-prod-routes');
const policies = require('../../api/config/prod/voice-guidance.json');

const exerciseInstalled = async (createDatabases, auth, cookie, revoke) => {
  const { database, connectionString, cleanup } = await createDatabases();
  const config = {
    policies, connectionString, pepper: randomUUID(), secret: randomUUID(),
    ring: { active: 'one', keys: { one: randomUUID() } }
  };
  const id = randomUUID();
  const headers = {
    cookie, 'Content-Type': 'application/json', 'X-CHT-Request': '1', 'Idempotency-Key': randomUUID()
  };
  const body = JSON.stringify({
    resourceId: id, patientId: randomUUID(), languageCode: 'en-IN', guidanceScript: 'Synthetic note', consent: true
  });
  const session = async exercise => {
    const service = await start(config, { vault: database }, auth);
    const app = express();
    let server;
    try {
      registerProdRoutes(app, { deps: service });
      server = await new Promise((resolve, reject) => {
        const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
        listener.on('error', reject);
      });
      const origin = 'http://127.0.0.1:' + server.address().port;
      const url = origin + '/api/v2/prod/voice-guidance';
      await exercise(url);
    } finally {
      if (server) {
        await new Promise(resolve => server.close(resolve));
      }
      await service.close();
    }
  };

  try {
    await session(async url => {
      const denied = await fetch(url, { method: 'POST', headers: { ...headers, 'X-CHT-Request': '0' }, body });
      assert.equal(denied.status, 403);
      const saved = await fetch(url, { method: 'POST', headers, body });
      assert.equal(saved.status, 201);
      await saved.arrayBuffer();
    });
    // Re-open both stores with the previous session and mutation key.
    await session(async url => {
      const replay = await fetch(url, { method: 'POST', headers, body });
      assert.equal(replay.status, 201);
      assert.equal((await replay.json()).idempotentReplay, true);
      const read = () => fetch(url + '/' + id, { headers: { cookie } });
      const restored = await (await read()).json();
      assert.equal(restored.item.version, 1);
      assert.equal(restored.item.guidanceScript, undefined);
      assert.equal((await (await fetch(url + '/ledger', { headers: { cookie } })).json()).count, 1);
      await revoke();
      assert.equal((await read()).status, 401);
    });
  } finally {
    try {
      await database.destroy();
    } finally {
      await cleanup();
    }
  }
};

module.exports = { exerciseInstalled };
