'use strict';

const { relationshipCheck } = require('../../services/prod-relationships');
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { setTimeout: delay } = require('node:timers/promises');
const { ProdPostgresRepository } = require('../../repositories/prod-postgres-repository');
const { withFeatureKey, identifier, fault, canonical, buildCloudEvent, verifyCloudEvent, validateSchema } =
  require('../../services/prod-runtime');

// One budget across all feature aliases, additional to the shared tenant limit.
const signatureBudget = rateLimit({
  windowMs: 10000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: req => req.principal.tenantId + ':' + req.principal.actorId,
  handler: (req, res) => res.status(429).json({ error: { code: 'SIGNATURE_RATE_LIMIT' } })
});

const invalid = () => fault(400, 'VALIDATION_ERROR');
const allowed = (roles, principal) => roles.some(role => principal.roles.includes(role));
const validRoles = roles => Array.isArray(roles) && roles.length && roles.every(identifier);

const descriptor = (spec, slug, policy) => {
  const { fields, readRoles, writeRoles, deleteRoles, transitions, initial } = policy;
  if (!identifier(spec.collection) || ![readRoles, writeRoles, deleteRoles, initial].every(validRoles) ||
    (policy.initialStatus !== undefined && !initial.includes(policy.initialStatus)) ||
    !Array.isArray(transitions) || !fields || Array.isArray(fields) || typeof fields !== 'object' ||
    !spec.requiredFields.every(field => Object.hasOwn(fields, field)) ||
    Object.keys(fields).some(k => !identifier(k) || ['tenantId', 'actorId', 'resourceId', 'expectedVersion',
      'status', 'currentState', 'constructor', 'prototype', '__proto__'].includes(k) ||
      !['string', 'number', 'boolean', 'object', 'array'].includes(fields[k])) ||
    transitions.some(t => !identifier(t.from) || !identifier(t.to) || !validRoles(t.roles))) {
    throw fault(500, 'INVALID_FEATURE_POLICY');
  }
  return { featureId: spec.featureId, slug, fields, required: spec.requiredFields, readRoles, writeRoles,
    deleteRoles, transitions };
};

const describe = (info, principal) => ({
  featureId: info.featureId, slug: info.slug, fields: info.fields, required: info.required,
  canCreate: allowed(info.writeRoles, principal),
  canDelete: allowed(info.deleteRoles, principal),
  transitions: info.transitions.filter(t => allowed(t.roles, principal)).map(({ from, to }) => ({ from, to }))
});

const initialRecord = (record, policy) => {
  // A stateless transform can opt in to an explicit server policy. Never override a returned status.
  const status = Object.hasOwn(record, 'status') ? record.status : policy.initialStatus;
  if (!policy.initial.includes(status)) {
    throw fault(422, 'INVALID_INITIAL_STATE');
  }
  return { ...record, status };
};

const validateBody = (body, policy, required) => {
  validateSchema(body, required);
  canonical(body);
  for (const [field, value] of Object.entries(body)) {
    if (field === 'resourceId') {
      continue;
    }
    const type = Array.isArray(value) ? 'array' : typeof value;
    if (value === null || !Object.hasOwn(policy.fields, field) || type !== policy.fields[field]) {
      throw invalid();
    }
  }
};

const transition = (policy, principal, previous, target) => {
  const edge = policy.transitions.find(t => t.from === previous.status && t.to === target);
  if (!edge) {
    throw fault(409, 'INVALID_TRANSITION');
  }
  if (!allowed(edge.roles, principal)) {
    throw fault(403, 'TRANSITION_FORBIDDEN');
  }
  return { status: target };
};

const pagination = (query, ledger = false) => {
  const { cursor = '', limit = '25' } = query;
  if (typeof limit !== 'string' || !/^[1-9]\d?$|^100$/.test(limit) || typeof cursor !== 'string' ||
    (cursor && !(ledger ? /^\d{1,18}$/.test(cursor) : identifier(cursor)))) {
    throw invalid();
  }
  return { limit: Number(limit), cursor };
};

const sendError = (err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }
  const status = err.status || err.statusCode;
  const safe = [400, 401, 403, 404, 409, 413, 415, 422, 429].includes(status);
  if (err.retryAfterSec) {
    res.set('Retry-After', String(err.retryAfterSec));
  }
  const code = err.code || err.errorCode;
  const knownCode = typeof code === 'string' && /^[A-Z_0-9]{1,64}$/.test(code);
  return res.status(safe ? status : 503).json({ error: {
    code: safe && knownCode ? code : 'REQUEST_FAILED'
  } });
};

const createFeatureRouter = (spec, deps) => {
  const router = express.Router();
  const { slug, policy, resilience, authComp, secret } = deps;
  const authorize = relationshipCheck(deps);
  const info = descriptor(spec, slug, policy);
  const repository = new ProdPostgresRepository(deps, spec, slug);
  const { featureId, collection, eventType } = spec;
  router.use(authComp.guard({ requiredRoles: info.readRoles }));
  router.use(async (req, res, next) => {
    await resilience.consumeRateToken(req.principal.tenantId);
    next();
  });
  if (authorize) {
    router.use(async (req, res, next) => {
      const segment = req.path.split('/')[1];
      const collection = !segment || ['metadata', 'ledger', 'stream', 'verify-event'].includes(segment.toLowerCase());
      if (['GET', 'HEAD'].includes(req.method) || (req.method === 'POST' && segment)) {
        await authorize(req.principal, 'view', collection || !identifier(segment) ? '*' : segment);
      }
      next();
    });
  }
  router.use(express.json({ limit: '128kb', inflate: false }));
  router.get('/metadata', async (req, res) => {
    const circuitOpen = await resilience.isCircuitOpen(req.principal.tenantId);
    res.json({ ...describe(info, req.principal), collection, eventType, circuitOpen });
  });
  router.get('/ledger', async (req, res) => {
    res.json(await repository.listUsageLedger(req.principal.tenantId, pagination(req.query, true)));
  });
  router.post('/verify-event', signatureBudget, (req, res) => {
    const valid = verifyCloudEvent(req.body?.cloudEvent, secret, req.principal.tenantId, featureId);
    res.status(valid ? 200 : 400).json({ valid });
  });
  router.get('/stream', async (req, res) => {
    const { tenantId } = req.principal;
    const query = { cursor: req.get('Last-Event-ID') || req.query.cursor };
    const options = pagination(query, true);
    res.set('Content-Type', 'text/event-stream');
    res.set('X-Accel-Buffering', 'no');
    const ready = buildCloudEvent(featureId, tenantId, eventType + '.stream.ready', { collection }, secret);
    res.write('event: ready\ndata: ' + JSON.stringify(ready) + '\n\n');
    // Bounded streams require periodic reauthentication. The ledger survives cross-replica reconnects.
    const until = Date.now() + 25000;
    do {
      await authorize?.(req.principal, 'view');
      const { entries } = await repository.listUsageLedger(tenantId, options);
      for (const { seq, event } of entries) {
        const frame = 'id: ' + seq + '\nevent: cloudevent\ndata: ' + JSON.stringify(event) + '\n\n';
        if (res.destroyed || !res.write(frame)) {
          return res.end();
        }
        options.cursor = seq;
      }
      if (req.query.once === 'true' || res.destroyed) {
        break;
      }
      await delay(1500);
    } while (!res.destroyed && Date.now() < until);
    return res.end();
  });
  router.get('/', async (req, res) => {
    res.json(await repository.listResources(req.principal.tenantId, pagination(req.query)));
  });
  router.get('/:resourceId', async (req, res) => {
    if (!identifier(req.params.resourceId)) {
      throw invalid();
    }
    res.json({ item: await repository.getResource(req.principal.tenantId, req.params.resourceId) });
  });

  const write = async (req, res) => {
    const { principal, method, body } = req;
    const { tenantId, actorId } = principal;
    const create = method === 'POST';
    const key = req.get('Idempotency-Key');
    let id = create ? body?.resourceId : req.params.resourceId;
    if (!identifier(key) || (id !== undefined && (!identifier(id) ||
      ['metadata', 'ledger', 'stream', 'verify-event'].includes(id.toLowerCase())))) {
      throw invalid();
    }
    if (principal.authMethod === 'couchdb-session' &&
      (req.get('X-CHT-Request') !== '1' || req.get('Sec-Fetch-Site') === 'cross-site')) {
      throw fault(403, 'CSRF_REJECTED');
    }
    if (create) {
      if (!allowed(info.writeRoles, principal)) {
        throw fault(403, 'FORBIDDEN_ROLE');
      }
      validateBody(body, policy, spec.requiredFields);
      if (spec.resolveId) {
        id = spec.resolveId(body, principal);
      }
    } else {
      const required = method === 'PUT' ? ['expectedVersion', 'status'] : ['expectedVersion'];
      validateSchema(body, required);
      if (Object.keys(body).length !== required.length || !Number.isSafeInteger(body.expectedVersion) ||
        body.expectedVersion < 1 || (method === 'PUT' && !identifier(body.status))) {
        throw invalid();
      }
      if (method === 'DELETE' && !allowed(info.deleteRoles, principal)) {
        throw fault(403, 'FORBIDDEN_ROLE');
      }
    }
    const transform = (previous, encryptionKey) => {
      if (!create) {
        return transition(policy, principal, previous, body.status);
      }
      const record = withFeatureKey(encryptionKey, key => spec.transformCreate(body, {
        tenantId, actorId, encryptionKey: key
      }));
      return { ...initialRecord(record, policy), encryptionKid: encryptionKey.active };
    };
    await resilience.assertCircuitClosed(tenantId);
    try {
      const result = await repository.mutate({ principal, method, id: id || '', key, body, transform, authorize });
      res.status(create ? 201 : 200).json(result);
    } catch (err) {
      if ((err.status || err.statusCode || 500) >= 500) {
        await resilience.recordFailure(tenantId);
      }
      throw err;
    }
  };
  router.post('/', write);
  router.put('/:resourceId', write);
  router.delete('/:resourceId', write);
  router.use((req, res) => res.sendStatus(404));
  router.use(sendError);
  return router;
};

module.exports = {
  createFeatureRouter, descriptor, describe, transition, initialRecord, validateBody, pagination, sendError
};
