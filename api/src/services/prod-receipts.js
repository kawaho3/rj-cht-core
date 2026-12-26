'use strict';

const { createHmac, timingSafeEqual } = require('node:crypto');
const { fault } = require('./prod-runtime');

const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const signature = (secret, scope, featureId, id, checksum, issued) => {
  return createHmac('sha256', secret).update(JSON.stringify([
    'cht-native-receipt-v1', scope.tenantId, scope.actorId, featureId, id, checksum, issued
  ])).digest('hex');
};

// Attest a verified native operation, never a caller-supplied count, encryption flag or aggregate.
const issue = (secret, scope, featureId, snapshot, now = Date.now()) => {
  const { id, audit_checksum: checksum, status } = snapshot;
  if (!digest(id) || !digest(checksum) || status !== (featureId === 'R39-F01' ? 'completed' : 'committed')) {
    return null;
  }
  return [now, checksum, signature(secret, scope, featureId, id, checksum, now)].join('.');
};

const attach = (req, res, featureId, tenantId, snapshot) => {
  if (req.get('X-CHT-Receipt') !== '1' || !req.userCtx?.name) {
    return;
  }
  const runtime = require('./prod-foundation').current();
  if (runtime) {
    const proof = issue(runtime.secret, { tenantId, actorId: req.userCtx.name }, featureId, snapshot);
    if (proof) {
      res.set('X-CHT-Receipt', proof);
    }
  }
};

const verify = (secret, ctx, featureId, body, now = Date.now()) => {
  const { receiptId, receiptProof, resourceId } = body;
  if (!digest(receiptId) || typeof receiptProof !== 'string' ||
      !/^\d{13}\.[0-9a-f]{64}\.[0-9a-f]{64}$/.test(receiptProof)) {
    throw fault(400, 'INVALID_RECEIPT');
  }
  const [time, checksum, mac] = receiptProof.split('.');
  const issued = Number(time);
  const expected = signature(secret, ctx, featureId, receiptId, checksum, issued);
  if (!timingSafeEqual(Buffer.from(expected), Buffer.from(mac)) ||
      issued > now || now - issued > 300000 || resourceId !== checksum) {
    throw fault(403, 'UNVERIFIED_RECEIPT');
  }
  return { receiptId, auditChecksum: checksum, status: 'verified' };
};

module.exports = { attach, issue, verify };
