'use strict';

const crypto = require('crypto');
const { EventEmitter } = require('events');
const express = require('express');
const { ProdCouchDbRepository } = require('../../repositories/prod-couchdb-repository');
const { createProdAuthComposition } = require('../../middleware/prod-auth-composition');
const {
  buildCloudEvent,
  verifyCloudEvent,
  TenantResilienceControls,
  validateSchema
} = require('../../services/prod-runtime');

const createFeatureRouter = (spec, deps = {}) => {
  const router = express.Router();
  const eventBus = deps.eventBus || new EventEmitter();
  const repository = deps.repository || new ProdCouchDbRepository(deps.db || require('../../db'));
  const authComp = deps.authComp || createProdAuthComposition({
    repository,
    chtAuth: deps.chtAuth || require('../../auth'),
    getSigningSecret: deps.getSigningSecret,
    getEncryptionKey: deps.getEncryptionKey
  });
  const resilience = deps.resilience || new TenantResilienceControls(deps.resilienceOptions);
  const readGuard = authComp.guard({ requiredRoles: ['chw', 'clinician', 'supervisor', 'admin'] });
  const writeGuard = authComp.guard({ requiredRoles: ['clinician', 'supervisor', 'admin'] });

  const sendError = (res, err) => {
    if (err && err.retryAfterSec) {
      res.set('Retry-After', String(err.retryAfterSec));
    }
    return res.status((err && err.status) || 500).json({
      error: { code: (err && err.code) || 'INTERNAL_ERROR', message: err.message }
    });
  };

  router.get('/metadata', readGuard, (req, res) => {
    const startMs = Date.now();
    res.status(200).json({
      featureId: spec.featureId,
      collection: spec.collection,
      eventType: spec.eventType,
      circuitOpen: resilience.isCircuitOpen(req.principal.tenantId),
      serverLatencyMs: Math.max(1, Date.now() - startMs)
    });
  });

  router.get('/ledger', readGuard, async (req, res) => {
    const startMs = Date.now();
    try {
      resilience.consumeRateToken(req.principal.tenantId);
      const entries = await repository.listUsageLedger(req.principal.tenantId, spec.featureId);
      return res.status(200).json({
        entries,
        count: entries.length,
        serverLatencyMs: Math.max(1, Date.now() - startMs)
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  router.post('/verify-event', readGuard, (req, res) => {
    try {
      const valid = verifyCloudEvent(req.body && req.body.cloudEvent, authComp.getSigningSecret());
      if (!valid) {
        return res.status(400).json({ valid: false, code: 'INVALID_CLOUDEVENT_SIGNATURE' });
      }
      return res.status(200).json({ valid: true });
    } catch (err) {
      return sendError(res, err);
    }
  });

  router.get('/stream', readGuard, (req, res) => {
    const { tenantId } = req.principal;
    try {
      resilience.consumeRateToken(tenantId);
    } catch (err) {
      return sendError(res, err);
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-store');
    res.setHeader('Connection', 'keep-alive');

    const heartbeat = buildCloudEvent(
      spec.featureId,
      tenantId,
      `${spec.eventType}.stream.ready`,
      { collection: spec.collection },
      authComp.getSigningSecret()
    );
    res.write(`event: cloudevent\ndata: ${JSON.stringify(heartbeat)}\n\n`);

    if (req.query && req.query.once === 'true') {
      return res.end();
    }

    const channel = `${tenantId}:${spec.featureId}`;
    const onEvent = (cloudEvent) => {
      res.write(`event: cloudevent\ndata: ${JSON.stringify(cloudEvent)}\n\n`);
    };
    eventBus.on(channel, onEvent);
    req.on('close', () => {
      eventBus.removeListener(channel, onEvent);
    });
    return undefined;
  });

  router.get('/', readGuard, async (req, res) => {
    const startMs = Date.now();
    try {
      resilience.consumeRateToken(req.principal.tenantId);
      const items = await repository.listResources(req.principal.tenantId, spec.collection);
      return res.status(200).json({
        items,
        count: items.length,
        degraded: resilience.isCircuitOpen(req.principal.tenantId),
        serverLatencyMs: Math.max(1, Date.now() - startMs)
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  router.get('/:resourceId', readGuard, async (req, res) => {
    const startMs = Date.now();
    const { tenantId } = req.principal;
    try {
      resilience.consumeRateToken(tenantId);
      const item = await repository.getResource(tenantId, spec.collection, req.params.resourceId);
      if (!item) {
        return res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'Resource not found' }
        });
      }
      return res.status(200).json({
        item,
        serverLatencyMs: Math.max(1, Date.now() - startMs)
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  router.post('/', writeGuard, async (req, res) => {
    const startMs = Date.now();
    const { tenantId, actorId } = req.principal;
    try {
      resilience.assertCircuitClosed(tenantId);
      resilience.consumeRateToken(tenantId);
      validateSchema(req.body, spec.requiredFields);

      const idemKey = typeof req.headers['idempotency-key'] === 'string'
        ? req.headers['idempotency-key'].trim()
        : '';
      if (idemKey) {
        const cached = await repository.getIdempotencyRecord(tenantId, idemKey);
        if (cached) {
          return res.status(cached.statusCode).json({ ...cached.responseBody, idempotentReplay: true });
        }
      }

      const fallbackId = crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(12).toString('hex');
      const resourceId = req.body.resourceId ? String(req.body.resourceId).trim() : fallbackId;

      const domainData = spec.transformCreate(req.body, {
        tenantId,
        actorId,
        encryptionKey: authComp.getEncryptionKey()
      });
      const created = await repository.createResource(tenantId, spec.collection, resourceId, domainData);
      await repository.appendUsageLedger({
        tenantId,
        featureId: spec.featureId,
        actorId,
        units: 1,
        eventType: spec.eventType
      });
      const cloudEvent = buildCloudEvent(
        spec.featureId,
        tenantId,
        spec.eventType,
        { resourceId, version: created.version },
        authComp.getSigningSecret()
      );
      eventBus.emit(`${tenantId}:${spec.featureId}`, cloudEvent);
      const responseBody = {
        item: created,
        cloudEvent,
        serverLatencyMs: Math.max(1, Date.now() - startMs)
      };
      if (idemKey) {
        await repository.saveIdempotencyRecord(tenantId, idemKey, spec.collection, 201, responseBody);
      }
      return res.status(201).json(responseBody);
    } catch (err) {
      if (!err.status || err.status >= 500) {
        resilience.recordFailure(tenantId);
      }
      return sendError(res, err);
    }
  });

  router.put('/:resourceId', writeGuard, async (req, res) => {
    const startMs = Date.now();
    const { tenantId, actorId } = req.principal;
    try {
      resilience.assertCircuitClosed(tenantId);
      resilience.consumeRateToken(tenantId);
      validateSchema(req.body, ['expectedVersion']);
      const patch = spec.transformUpdate
        ? spec.transformUpdate(req.body, { encryptionKey: authComp.getEncryptionKey() })
        : { status: req.body.status || 'updated' };
      const updated = await repository.updateResource(
        tenantId,
        spec.collection,
        req.params.resourceId,
        req.body.expectedVersion,
        patch
      );
      await repository.appendUsageLedger({
        tenantId,
        featureId: spec.featureId,
        actorId,
        units: 1,
        eventType: `${spec.eventType}.updated`
      });
      const cloudEvent = buildCloudEvent(
        spec.featureId,
        tenantId,
        `${spec.eventType}.updated`,
        { resourceId: updated.resourceId, version: updated.version },
        authComp.getSigningSecret()
      );
      eventBus.emit(`${tenantId}:${spec.featureId}`, cloudEvent);
      return res.status(200).json({
        item: updated,
        cloudEvent,
        serverLatencyMs: Math.max(1, Date.now() - startMs)
      });
    } catch (err) {
      if (!err.status || err.status >= 500) {
        resilience.recordFailure(tenantId);
      }
      return sendError(res, err);
    }
  });

  router.delete('/:resourceId', writeGuard, async (req, res) => {
    const startMs = Date.now();
    const { tenantId, actorId } = req.principal;
    try {
      resilience.assertCircuitClosed(tenantId);
      resilience.consumeRateToken(tenantId);
      const deleted = await repository.softDeleteResource(tenantId, spec.collection, req.params.resourceId);
      await repository.appendUsageLedger({
        tenantId,
        featureId: spec.featureId,
        actorId,
        units: 1,
        eventType: `${spec.eventType}.deleted`
      });
      const cloudEvent = buildCloudEvent(
        spec.featureId,
        tenantId,
        `${spec.eventType}.deleted`,
        { resourceId: deleted.resourceId, version: deleted.version },
        authComp.getSigningSecret()
      );
      eventBus.emit(`${tenantId}:${spec.featureId}`, cloudEvent);
      return res.status(200).json({
        deleted,
        cloudEvent,
        serverLatencyMs: Math.max(1, Date.now() - startMs)
      });
    } catch (err) {
      if (!err.status || err.status >= 500) {
        resilience.recordFailure(tenantId);
      }
      return sendError(res, err);
    }
  });

  return router;
};

module.exports = {
  createFeatureRouter
};
