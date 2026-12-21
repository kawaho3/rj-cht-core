'use strict';

const crypto = require('crypto');
const { encryptField } = require('../../services/prod-runtime');
const { createFeatureRouter } = require('./create-feature-router');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const SPEC = {
  featureId: 'R39-F26',
  collection: 'comms_email_log_f26',
  eventType: 'com.vitatalent.r39.r25_branded_email_edge_inbound_reply_pipe.v1',
  requiredFields: ['recipientEmail', 'dkimDomain', 'bodyText'],
  transformCreate: (body, ctx) => {
    const recipientEmail = String(body.recipientEmail).trim().toLowerCase();
    if (!EMAIL_RE.test(recipientEmail)) {
      const err = new Error('Invalid recipientEmail address');
      err.status = 400;
      err.code = 'INVALID_EMAIL';
      throw err;
    }
    const dkimDomain = String(body.dkimDomain).trim().toLowerCase();
    const recipientHashSha256 = crypto.createHash('sha256').update(recipientEmail).digest('hex');
    const dispatchHmacSha256 = crypto
      .createHmac('sha256', ctx.encryptionKey || 'fallback-disabled')
      .update(`${ctx.tenantId}:${dkimDomain}:${recipientHashSha256}`)
      .digest('hex');
    const enc = encryptField(String(body.bodyText), ctx.encryptionKey);
    return {
      recipientHashSha256,
      dkimDomain,
      mtaStsEnforced: body.mtaStsEnforced !== false,
      dispatchHmacSha256,
      bodyCiphertext: enc.ciphertext,
      bodyIv: enc.iv,
      bodyTag: enc.tag,
      status: 'enqueued'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'delivered').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
