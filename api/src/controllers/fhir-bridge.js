const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { WebSocketServer, WebSocket } = require('ws');
const { trace, ROOT_CONTEXT, SpanStatusCode } = require('@opentelemetry/api');
const auth = require('../auth');
const db = require('../db');
const exportDhis = require('../services/export/dhis');
const { PATH, mac, fail, check, filters } = require('../../../core/fhir/fhir_r4_dhis2_interoperability_bridge_schema');
const { createAdapter, withDeadline, unavailable } =
  require('../../../core/fhir/fhir_r4_dhis2_interoperability_bridge_adapter');
const { createService, project } = require('../../../core/fhir/fhir_r4_dhis2_interoperability_bridge_service');

let running;
let queued = 0;
const observe = (name, startTime, success) => {
  if (queued >= 1000) {
    return;
  }
  queued++;
  const end = Date.now();
  setImmediate(() => {
    queued--;
    try {
      const span = trace.getTracer('internal.core.fhir', '1.0.0').startSpan(name, { startTime }, ROOT_CONTEXT);
      span.setStatus({ code: success ? SpanStatusCode.OK : SpanStatusCode.ERROR });
      span.end(end);
    } catch {
      // No request data in telemetry, and no dependency on a running exporter.
    }
  });
};

const configure = (tenant, origin, directory) => {
  check(/^[a-z0-9][a-z0-9_-]{0,62}$/.test(tenant) && new URL(origin).origin === origin &&
    origin.startsWith('https://'), 'INVALID_CONFIGURATION');
  const secret = fs.readFileSync(path.join(directory, 'audit.key'));
  const verifier = crypto.createPublicKey(fs.readFileSync(path.join(directory, 'r08.pub')));
  check(secret.length === 32 && verifier.asymmetricKeyType === 'ed25519', 'INVALID_KEYS');
  return { tenant, origin, secret, verifier };
};

const errorInfo = err => {
  const status = err.bridgeStatus || (err.type && [400, 413, 415].includes(err.status) ? err.status : 503);
  const retryable = status === 503;
  const fallback = retryable ? 'OWN39_PROVIDER_UNAVAILABLE' : 'INVALID_REQUEST';
  return {
    status,
    body: {
      code: err.bridgeStatus ? err.code : fallback,
      retryable, degraded_fallback_used: retryable, correlation_id: crypto.randomUUID(),
    },
  };
};

const cursor = value => {
  if (value === undefined) {
    return 0;
  }
  check(typeof value === 'string' && /^(0|[1-9][0-9]{0,10})$/.test(value), 'INVALID_CURSOR');
  return Number(value);
};

const createBridge = (config, store = createAdapter(db, exportDhis)) => {
  const rooms = new Map();
  const checking = new Map();
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 1024 });

  // Coalesce only simultaneous lookups of identical credentials. Never cache past permission checks.
  const authorize = async headers => {
    const { cookie, authorization } = headers;
    if (!cookie && !authorization) {
      fail(401, 'UNAUTHENTICATED');
    }
    const token = mac(config.secret, [cookie, authorization]);
    if (!checking.has(token)) {
      if (checking.size >= 128) {
        throw unavailable();
      }
      const credentials = {};
      if (cookie) {
        credentials.cookie = cookie;
      }
      if (authorization) {
        credentials.authorization = authorization;
      }
      const lookup = auth.getUserCtx({ headers: credentials }).catch(err => {
        if (err.code === 401 || err.status === 401 || err.message === 'Failed to authenticate') {
          fail(401, 'UNAUTHENTICATED');
        }
        throw err;
      }).finally(() => checking.delete(token));
      checking.set(token, lookup);
    }
    const user = await checking.get(token);
    if (!user?.name) {
      fail(401, 'UNAUTHENTICATED');
    }
    if (!auth.isOnlineOnly(user) ||
        !(auth.hasAllPermissions(user, ['can_export_dhis']) || auth.hasAllPermissions(user, ['can_export_all']))) {
      fail(403, 'FORBIDDEN');
    }
    return { user, name: user.name, owner: mac(config.secret, [config.tenant, user.name]) };
  };

  const publish = doc => {
    const room = rooms.get(doc._id);
    if (room && doc.cursor > room.latest.cursor) {
      room.latest = doc;
      for (const refresh of room.peers) {
        refresh();
      }
    }
  };
  const service = createService(config, store, publish);
  const router = express.Router();
  const protect = req => {
    if (!req.socket.encrypted && req.headers['x-forwarded-proto'] !== 'https') {
      fail(403, 'HTTPS_REQUIRED');
    }
    if (req.headers.origin && req.headers.origin !== config.origin) {
      fail(403, 'ORIGIN_DENIED');
    }
  };

  const handle = (name, fn) => async (req, res) => {
    const start = Date.now();
    const current = async () => {
      const actor = await authorize(req.headers);
      if (req.aborted || res.destroyed || Date.now() - start >= 350) {
        throw unavailable();
      }
      return actor;
    };
    const action = async () => {
      const actor = await current();
      req.userCtx = actor.user;
      return fn(req, actor, current);
    };
    try {
      const result = await withDeadline(action());
      if (name === 'Bridge.Snapshot') {
        require('../services/prod-receipts').attach(req, res, 'R39-F03', config.tenant, result);
      }
      res.json(result);
    } finally {
      observe(name, start, res.headersSent);
    }
  };
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    protect(req);
    next();
  });
  router.use(express.json({ limit: '192kb', inflate: false }));
  router.post('/source', handle('Bridge.Source', async (req, actor) => {
    const scope = filters(req.body);
    const account = await auth.getUserSettings(actor.user, { hydrate: false });
    const assigned = account?.facility_id;
    if (account?.name !== actor.name || account.inactive || !Array.isArray(assigned) || !assigned.length) {
      fail(403, 'FACILITY_DENIED');
    }
    // The export aggregates every matching location. Reject ambiguous mappings
    // that would mix an unassigned facility into an otherwise permitted total.
    const { rows } = await db.medic.query('medic-admin/contacts_by_dhis_orgunit', {
      key: scope.orgUnit, include_docs: true
    });
    const matches = rows.map(row => row.doc).filter(doc => [doc?.dhis].flat().some(binding => {
      return binding?.orgUnit === scope.orgUnit && (!binding.dataSet || binding.dataSet === scope.dataSet);
    }));
    if (!matches.length || matches.some(doc => !doc._id || !assigned.includes(doc._id))) {
      fail(403, 'FACILITY_DENIED');
    }
    return store.source(scope);
  }));
  const submit = (req, actor, current) => service.commit(actor, req.get('Idempotency-Key'), req.body, current);
  router.post('/', handle('Bridge.Commit', submit));
  router.get('/:id', handle('Bridge.Snapshot', async (req, actor) => {
    const since = cursor(req.query.since);
    return project(await service.read(actor, req.params.id), since);
  }));
  router.use((req, res) => res.sendStatus(404));
  router.use((err, req, res, next) => {
    if (res.headersSent) {
      return next(err);
    }
    const { status, body } = errorInfo(err);
    if (body.retryable) {
      res.set('Retry-After', '15');
    }
    res.status(status).json(body);
  });

  // One feed per active stream. Read update_seq before the snapshot to close the subscribe/read race.
  const join = (actor, doc, sequence) => {
    const address = doc._id;
    if (rooms.has(address)) {
      publish(doc);
      return rooms.get(address);
    }
    const feed = store.watch(address, sequence);
    const room = { latest: doc, peers: new Set(), feed };
    rooms.set(address, room);
    const abort = () => {
      for (const refresh of room.peers) {
        refresh(true);
      }
    };
    feed.on('error', abort).on('change', change => {
      try {
        publish(service.verify(actor, doc.id, change.doc));
      } catch {
        abort();
      }
    });
    return room;
  };

  const subscribe = (ws, headers, session) => {
    const { actor, doc, sequence } = session;
    const room = join(actor, doc, sequence);
    let since = session.since;
    let first = true;
    let sending = false;
    let alive = true;
    const refresh = async failed => {
      if (failed) {
        return ws.close(1013);
      }
      if (sending || ws.readyState !== WebSocket.OPEN) {
        return;
      }
      sending = true;
      try {
        if (!first && (await withDeadline(authorize(headers))).owner !== actor.owner) {
          return ws.close(1008);
        }
        if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > 512 * 1024) {
          return ws.close(1013);
        }
        const latest = room.latest;
        ws.send(Buffer.from(JSON.stringify(project(latest, since))));
        since = latest.cursor;
        first = false;
      } catch (err) {
        ws.close(err.bridgeStatus ? 1008 : 1013);
      } finally {
        sending = false;
      }
    };
    room.peers.add(refresh);
    const heartbeat = setInterval(() => {
      if (!alive) {
        return ws.terminate();
      }
      alive = false;
      ws.ping();
    }, 25000);
    ws.on('pong', () => alive = true);
    ws.on('message', () => ws.close(1008));
    ws.on('error', () => ws.terminate());
    ws.on('close', () => {
      clearInterval(heartbeat);
      room.peers.delete(refresh);
      if (!room.peers.size) {
        rooms.delete(doc._id);
        room.feed.cancel();
      }
    });
    refresh();
  };

  let connecting = 0;
  const upgrade = async (req, socket, head) => {
    const start = Date.now();
    socket.on('error', () => socket.destroy());
    connecting++;
    const open = async () => {
      if (connecting + wss.clients.size > 256) {
        throw unavailable();
      }
      protect(req);
      const match = req.url.match(new RegExp('^' + PATH + '/([a-f0-9]{64})/events(?:[?]since=([0-9]+))?$'));
      if (!match) {
        fail(404, 'NOT_FOUND');
      }
      const since = cursor(match[2]);
      const actor = await authorize(req.headers);
      const sequence = await store.sequence();
      const doc = await service.read(actor, match[1]);
      if (since > doc.cursor) {
        fail(409, 'CURSOR_AHEAD');
      }
      return { actor, doc, since, sequence };
    };
    try {
      const session = await withDeadline(open());
      wss.handleUpgrade(req, socket, head, ws => subscribe(ws, req.headers, session));
      observe('Bridge.Subscribe', start, true);
    } catch (err) {
      observe('Bridge.Subscribe', start, false);
      const { status } = errorInfo(err);
      socket.end('HTTP/1.1 ' + status + ' Rejected\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    } finally {
      connecting--;
    }
  };
  return { router, upgrade };
};

const start = server => {
  const { RJ_FHIR_TENANT_ID, RJ_FHIR_ORIGIN } = process.env;
  if (RJ_FHIR_TENANT_ID) {
    const config = configure(RJ_FHIR_TENANT_ID, RJ_FHIR_ORIGIN, '/run/secrets/rj-fhir');
    running = createBridge(config);
    server.on('upgrade', running.upgrade);
  }
};

const route = (req, res, next) => running ? running.router(req, res, next) : res.sendStatus(404);

module.exports = { createBridge, start, route, configure };
