const express = require('express');
const { STATUS_CODES } = require('node:http');
const { USER_ROLES } = require('@medic/constants');
const { merchant } = require('@medic/transitions/src/lib/visit-payments');
const authorization = require('../middleware/authorization');
const payments = require('../services/visit-payments');

const router = express.Router();
const error = (res, code) => res.status(code).json({ error: STATUS_CODES[code] });

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  req.paymentMerchant = merchant();
  if (!req.paymentMerchant) {
    return error(res, 404);
  }
  next();
});

// Verify Razorpay's original request bytes before any JSON parsing or CouchDB login.
router.post('/webhook', express.raw({ type: 'application/json', limit: '64kb', inflate: false }), async (req, res) => {
  if (!req.is('application/json')) {
    return error(res, 415);
  }
  const applied = await payments.reconcile(req.body, req.get('X-Razorpay-Signature'), req.paymentMerchant);
  res.json({ applied });
});

router.get('/:visitId', authorization.getUserCtx, async (req, res) => {
  if (!req.userCtx) {
    return error(res, 401);
  }
  const { roles } = req.userCtx;
  if (!Array.isArray(roles) || !roles.includes(USER_ROLES.COUCHDB_ADMIN)) {
    return error(res, 403);
  }
  res.json(await payments.get(req.params.visitId, req.paymentMerchant));
});

router.use((req, res) => error(res, 404));
router.use((err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }
  const status = err.status || err.code;
  return error(res, [400, 401, 404, 409, 413, 415].includes(status) ? status : 503);
});

module.exports = router;
