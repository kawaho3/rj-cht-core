const express = require('express');
const { setTimeout: delay } = require('node:timers/promises');
const { randomUUID } = require('node:crypto');
const logger = require('@medic/logger');
const { HTTP_HEADERS } = require('@medic/constants');
const auth = require('../auth');
const db = require('../db');
const health = require('../services/replication/replication-health');
const schema = require('../../../core/offline-first/offline_first_chw_field_sync_hardening_schema');
const { createAdapter, withDeadline } = require(
  '../../../core/offline-first/offline_first_chw_field_sync_hardening_adapter'
);
const { createService, terminal, snapshot } = require(
  '../../../core/offline-first/offline_first_chw_field_sync_hardening_service'
);

const router = express.Router();
const service = createService(createAdapter(db, health), id => {
  logger.warn('Field sync paused. Retry the same checkpoint. Job %s', id);
});

const authenticate = async req => {
  req.userCtx = await auth.getUserCtx(req).catch(err => {
    // CHT also reports an anonymous CouchDB session as a failed authentication.
    if (err.code === 401 || err.status === 401 || err.message === 'Failed to authenticate') {
      schema.fail(401);
    }
    throw err;
  });
  if (!req.userCtx?.name) {
    schema.fail(401);
  }
  if (auth.isOnlineOnly(req.userCtx)) {
    schema.fail(403);
  }
};

const authorize = async (session, config) => {
  const user = await auth.getUserSettings(session, { hydrate: false }).catch(err => {
    if (err.status === 404) {
      schema.fail(403);
    }
    throw err;
  });
  if (user?.name !== session.name || auth.isOnlineOnly(user)) {
    schema.fail(403);
  }
  return schema.principal(config, user);
};

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store, no-transform');
  req.syncConfig = schema.configuration();
  if (!req.syncConfig) {
    return res.sendStatus(404);
  }
  next();
});

let outstanding = 0;
const execute = async (req, action) => {
  if (outstanding >= 128) {
    schema.fail(503);
  }
  const deadline = performance.now() + 350;
  outstanding++;
  try {
    await authenticate(req);
    if (performance.now() >= deadline) {
      schema.fail(503);
    }
    const actor = await authorize(req.userCtx, req.syncConfig);
    if (performance.now() >= deadline) {
      schema.fail(503);
    }
    return { session: req.userCtx, result: await action(actor) };
  } finally {
    outstanding--;
  }
};

const pendingReads = new Map();
const control = async (req, action) => {
  if (req.method !== 'GET' || !req.headers.cookie || req.headers.authorization) {
    return (await withDeadline(execute(req, action))).result;
  }

  // Overlapping polls may share one live session check only when the complete credential,
  // headers and resource match. Never retain cookies, resolved permissions or completed reads.
  const headers = { ...req.headers };
  delete headers[HTTP_HEADERS.REQUEST_ID];
  const key = schema.sign(req.syncConfig.secret, [req.syncConfig.tenant, req.path, headers]);
  if (!pendingReads.has(key)) {
    const read = withDeadline(execute(req, action)).finally(() => pendingReads.delete(key));
    pendingReads.set(key, read);
  }
  const { session, result } = await pendingReads.get(key);
  req.userCtx = session;
  req.headers[HTTP_HEADERS.MEDIC_USER] = session.name;
  return result;
};

router.post('/', express.json({ limit: '2kb', inflate: false }), async (req, res) => {
  const result = await control(req, actor => service.submit(actor, req.get('Idempotency-Key'), req.body));
  res.location(`${req.baseUrl}/${result.id}`).status(terminal(result.status) ? 200 : 202).json(result);
});

router.get('/:id', async (req, res) => {
  const job = await control(req, actor => service.get(actor, req.params.id));
  res.json(snapshot(job));
});

router.get('/:id/events', async (req, res) => {
  const cursor = req.get('Last-Event-ID') ?? '0';
  if (!/^[0-4]$/.test(cursor)) {
    schema.fail(400);
  }
  let seen = Number(cursor);
  const { actor, first } = await control(req, async actor => ({
    actor, first: await service.get(actor, req.params.id),
  }));
  if (seen > first.events.length) {
    schema.fail(400);
  }
  if (terminal(first.status) && seen === first.events.length) {
    return res.status(204).end();
  }
  res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  let job = first;
  // Bounded streams replay durable events even if the worker is on a different API replica.
  for (let poll = 0; !res.destroyed; poll++) {
    for (const event of job.events.slice(seen)) {
      const { index, step, status, at, audit_checksum } = event;
      const data = { version: 1, id: job.id, index, step, status, at, audit_checksum };
      res.write(`id: ${index}\nevent: ${schema.EVENT}\ndata: ${JSON.stringify(data)}\n\n`);
      seen = index;
    }
    if (terminal(job.status) || poll === 10) {
      return res.end();
    }
    await delay(150);
    if (!res.destroyed) {
      job = await withDeadline(service.get(actor, job.id));
    }
  }
});

router.use((req, res) => res.sendStatus(404));
router.use((err, req, res, next) => {
  if (res.destroyed) {
    return next(err);
  }
  const status = err.syncStatus || (err.type && [400, 413, 415].includes(err.status) ? err.status : 503);
  const codes = {
    400: 'INVALID_CHECKPOINT', 401: 'UNAUTHENTICATED', 403: 'FORBIDDEN', 404: 'NOT_FOUND',
    409: 'CHECKPOINT_MISMATCH', 413: 'PAYLOAD_TOO_LARGE', 415: 'UNSUPPORTED_MEDIA',
    500: 'CHECKSUM_MISMATCH', 503: 'OWN39_PROVIDER_UNAVAILABLE',
  };
  const fallback = status === 503;
  const error = {
    code: codes[status], retryable: fallback, degraded_fallback_used: fallback,
    correlation_id: req.id || randomUUID(),
  };
  if (res.headersSent) {
    return res.end(`event: error\ndata: ${JSON.stringify(error)}\n\n`);
  }
  if (fallback) {
    res.set('Retry-After', '15');
  }
  res.status(status).json(error);
});

module.exports = router;
