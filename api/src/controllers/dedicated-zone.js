const { createPublicKey, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const path = require('node:path');
const express = require('express');
const { trace, ROOT_CONTEXT, SpanStatusCode } = require('@opentelemetry/api');
const auth = require('../auth');
const db = require('../db');
const forms = require('../services/forms');
const schema = require('../../../core/dedicated/dedicated_hipaa_phi_isolated_vpc_zone_schema');
const { createService, snapshot } = require('../../../core/dedicated/dedicated_hipaa_phi_isolated_vpc_zone_service');
const { createAdapter, createVault, deadline, unavailable } =
  require('../../../core/dedicated/dedicated_hipaa_phi_isolated_vpc_zone_adapter');

const permission = ['can_configure', 'can_export_all'];
let running;

// Keep request data and ambient baggage out of traces, even with a platform SDK installed.
let queued = 0;
const observe = (operation, startTime, failed) => {
  if (queued >= 1000) {
    return;
  }
  const endTime = Date.now();
  queued++;
  setImmediate(() => {
    queued--;
    try {
      const tracer = trace.getTracer('internal.core.dedicated', '1.0.0');
      const span = tracer.startSpan(operation, { startTime }, ROOT_CONTEXT);
      span.setStatus({ code: failed ? SpanStatusCode.ERROR : SpanStatusCode.OK });
      span.end(endTime);
    } catch {
      // Telemetry must never affect a receipt or expose the provider's error.
    }
  });
};

const measured = async (name, action) => {
  const start = Date.now();
  try {
    const result = await action();
    observe(name, start, false);
    return result;
  } catch (err) {
    observe(name, start, true);
    throw err;
  }
};

const configure = async (tenant, directory, root) => {
  if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(tenant)) {
    throw new Error('Invalid dedicated zone tenant');
  }
  const [secret, publicKey, ca, cert, key] = await Promise.all(
    ['audit.key', 'r08.pub', 'client-ca.crt', 'server.crt', 'server.key'].map(name => fs.readFile(
      path.join(directory, name)
    ))
  );
  const verifier = createPublicKey(publicKey);
  if (secret.length !== 32 || verifier.asymmetricKeyType !== 'ed25519') {
    throw new Error('Invalid dedicated zone key material');
  }
  const vault = path.join(root, tenant);
  await fs.mkdir(vault, { mode: 0o700, recursive: true });
  const stats = await fs.lstat(vault);
  if (!stats.isDirectory() || (stats.mode % 0o100) || stats.uid !== process.getuid()) {
    throw new Error('Dedicated storage must be a private directory owned by this service');
  }
  return { tenant, secret, verifier, vault, ca, cert, key };
};

const errorInfo = (err, id = randomUUID()) => {
  const status = err.zoneStatus || (err.type && [400, 413, 415].includes(err.status) ? err.status : 503);
  const retryable = status === 503;
  const fallbackCode = retryable ? 'OWN39_PROVIDER_UNAVAILABLE' : 'INVALID_REQUEST';
  return {
    status, body: {
      code: err.zoneStatus ? err.reason : fallbackCode,
      correlation_id: id, retryable, degraded_fallback_used: retryable,
    },
  };
};

const createZone = config => {
  const service = createService(config, createAdapter(db, forms), createVault(config.vault));
  let checking = 0;
  const authorize = async req => {
    if (checking >= 128) {
      throw unavailable();
    }
    checking++;
    try {
      const user = await auth.getUserCtx(req).catch(err => {
        if (err.status === 401 || err.code === 401 || err.message === 'Failed to authenticate') {
          schema.fail(401, 'UNAUTHENTICATED');
        }
        throw err;
      });
      if (!user?.name) {
        schema.fail(401, 'UNAUTHENTICATED');
      }
      req.userCtx = user;
      if (!auth.isOnlineOnly(user) || !auth.hasAllPermissions(user, permission)) {
        schema.fail(403, 'FORBIDDEN');
      }
      const owner = schema.sign(config, ['account', user.name, [...user.roles].sort()]);
      return { owner, name: user.name };
    } finally {
      checking--;
    }
  };

  const router = express.Router();
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!req.secure) {
      schema.fail(403, 'HTTPS_REQUIRED');
    }
    next();
  });
  const control = async (req, action) => {
    const actor = await deadline(authorize(req));
    return action(actor);
  };
  router.post('/', express.json({ limit: '2kb', inflate: false }), async (req, res) => {
    const submit = actor => service.submit(actor, req.get('Idempotency-Key'), req.body);
    const job = await measured('DedicatedZone.Submit', () => deadline(control(req, submit)));
    res.location(`${req.baseUrl}/${job.id}`).status(job.status === 'committed' ? 200 : 202).json(job);
  });
  router.get('/:id', async (req, res) => {
    const get = actor => service.get(actor, req.params.id);
    const job = await measured('DedicatedZone.Get', () => deadline(control(req, get)));
    const result = snapshot(job);
    require('../services/prod-receipts').attach(req, res, 'R39-F02', config.tenant, result);
    res.json(result);
  });
  router.use((req, res) => res.sendStatus(404));
  router.use((err, req, res, next) => {
    if (res.headersSent) {
      return next(err);
    }
    const { status, body } = errorInfo(err, req.id);
    if (body.retryable) {
      res.set('Retry-After', '15');
    }
    res.status(status).json(body);
  });

  return { router, service, authorize };
};

const listen = async (config, zone, address) => {
  const grpc = require('@grpc/grpc-js');
  const loader = require('@grpc/proto-loader');
  const definition = loader.loadSync(path.resolve(__dirname, '../../../core/dedicated/zone.proto'), {
    keepCase: true, oneofs: true,
  });
  const { DedicatedZone } = grpc.loadPackageDefinition(definition).internal.core.v1;
  const server = new grpc.Server({
    'grpc.max_receive_message_length': schema.BLOCK + 16,
    'grpc.max_concurrent_streams': 32,
  });
  const credentials = grpc.ServerCredentials.createSsl(config.ca, [{
    cert_chain: config.cert, private_key: config.key,
  }], true);
  const codes = {
    400: grpc.status.INVALID_ARGUMENT, 401: grpc.status.UNAUTHENTICATED, 403: grpc.status.PERMISSION_DENIED,
    404: grpc.status.NOT_FOUND, 409: grpc.status.FAILED_PRECONDITION, 422: grpc.status.INVALID_ARGUMENT,
    500: grpc.status.DATA_LOSS, 503: grpc.status.UNAVAILABLE,
  };

  const transfer = async call => {
    const send = async event => {
      if (!call.write(event)) {
        await deadline(once(call, 'drain'), 5000);
      }
    };
    const authorize = () => {
      const cookie = call.metadata.get('cookie');
      const basic = call.metadata.get('authorization');
      if (cookie.length + basic.length !== 1) {
        schema.fail(401, 'UNAUTHENTICATED');
      }
      const headers = cookie.length ? { cookie: cookie[0] } : { authorization: basic[0] };
      return zone.authorize({ headers });
    };
    try {
      const frames = call.iterator({ destroyOnReturn: false });
      const stream = () => zone.service.transfer(authorize, frames, send, () => call.cancelled);
      await measured('DedicatedZone.Transfer', stream);
      call.end();
    } catch (err) {
      const { status, body } = errorInfo(err);
      if (!call.cancelled) {
        call.emit('error', { code: codes[status], details: JSON.stringify(body) });
      }
    }
  };
  server.addService(DedicatedZone.service, { transfer });
  const port = await new Promise((resolve, reject) => {
    server.bindAsync(address, credentials, (err, bound) => err ? reject(err) : resolve(bound));
  });
  return { server, port };
};

const start = async () => {
  const tenant = process.env.RJ_PHI_TENANT_ID;
  if (!tenant) {
    return;
  }
  const config = await configure(tenant, '/run/secrets/rj-phi', '/var/lib/rj-phi');
  const zone = createZone(config);
  const { server } = await listen(config, zone, '0.0.0.0:50051');
  running = zone.router;
  return server;
};

const route = (req, res, next) => running ? running(req, res, next) : res.sendStatus(404);

module.exports = { start, route, configure, createZone, listen };
