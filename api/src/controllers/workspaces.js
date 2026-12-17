const { STATUS_CODES } = require('node:http');
const express = require('express');
const { USER_ROLES } = require('@medic/constants');
const authorization = require('../middleware/authorization');
const billing = require('../services/workspace-billing');
const workspaces = require('../services/workspaces');

const router = express.Router({ strict: true });
const bodyOptions = { type: 'application/json', limit: '8kb', inflate: false };
const json = express.json(bodyOptions);
const error = (res, code) => res.status(code).json({ code, error: STATUS_CODES[code] });
const statusCode = err => {
  const code = err.status || err.statusCode || err.code;
  return Number.isInteger(code) && code >= 400 && STATUS_CODES[code] ? code : 500;
};

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (process.env.WORKSPACES_ENABLED !== 'true') {
    return error(res, 404);
  }
  if (['POST', 'PUT'].includes(req.method) && !req.is('application/json')) {
    return error(res, 415);
  }
  next();
});

router.post('/subscription-events', express.raw(bodyOptions), async (req, res) => {
  const event = billing.verifyEvent(req.body, req.get('X-Workspace-Signature'));
  res.json(await workspaces.applyEvent(event));
});

// The shared auth handler can include upstream error details in its response.
router.use(authorization.getUserCtx, (req, res, next) => {
  if (req.authErr) {
    const code = statusCode(req.authErr);
    req.authErr = { code, message: STATUS_CODES[code] };
  }
  return authorization.handleAuthErrors(req, res, next);
});

router.post('/', json, async (req, res) => {
  // The application admin role does not grant permission to provision new tenants.
  const { roles } = req.userCtx;
  if (!Array.isArray(roles) || !roles.includes(USER_ROLES.COUCHDB_ADMIN)) {
    return error(res, 403);
  }
  res.status(201).json(await workspaces.create(req.body));
});

router.get('/:id', async (req, res) => {
  res.json(await workspaces.get(req.params.id, req.userCtx.name));
});

router.post('/:id/members', json, async (req, res) => {
  res.json(await workspaces.addMember(req.params.id, req.userCtx.name, req.body));
});

router.delete('/:id/members/:username', async (req, res) => {
  res.json(await workspaces.removeMember(req.params.id, req.userCtx.name, req.params.username));
});

router.put('/:id/records/:recordId', json, async (req, res) => {
  res.json(await workspaces.putRecord(req.params.id, req.userCtx.name, req.params.recordId, req.body));
});

router.get('/:id/records/:recordId', async (req, res) => {
  res.json(await workspaces.getRecord(req.params.id, req.userCtx.name, req.params.recordId));
});

// Never fall through to the CouchDB proxy or include parser errors and submitted data in responses.
router.use((req, res) => error(res, 404));
router.use((err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }
  return error(res, statusCode(err));
});

module.exports = router;
