'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_CHANNELS = new Set(['whatsapp', 'rcs']);

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F59',
  collection: 'rich_care_flows_f59',
  eventType: 'com.vitatalent.r39.whatsapp_rcs_rich_interactive_care_flows.v1',
  requiredFields: ['channel', 'templateId', 'interactiveButtons', 'confirmRatePct'],
  transformCreate: (body) => {
    const channel = String(body.channel).trim().toLowerCase();
    const templateId = String(body.templateId).trim();
    const confirmRatePct = Number(body.confirmRatePct);

    if (!ALLOWED_CHANNELS.has(channel)) {
      throw httpError(400, 'INVALID_CHANNEL', `Unsupported messaging channel: ${channel}`);
    }
    if (!Array.isArray(body.interactiveButtons) || body.interactiveButtons.length < 1) {
      throw httpError(400, 'INVALID_BUTTONS', 'interactiveButtons must be a non-empty array');
    }
    if (!Number.isFinite(confirmRatePct) || confirmRatePct < 0 || confirmRatePct > 100) {
      throw httpError(400, 'INVALID_CONFIRM_RATE', 'confirmRatePct must be between 0 and 100');
    }
    if (body.optInVerified !== true) {
      throw httpError(403, 'OPT_IN_TEMPLATE_REQUIRED', 'Opt-in template compliance is required');
    }
    if (body.templateApproved !== true) {
      throw httpError(422, 'TEMPLATE_NOT_APPROVED', 'Template must be pre-approved before dispatch');
    }

    const flowDigest = crypto
      .createHash('sha256')
      .update(`${channel}:${templateId}:${JSON.stringify(body.interactiveButtons)}`)
      .digest('hex');

    return {
      channel,
      templateId,
      templateApproved: true,
      optInVerified: true,
      interactiveButtons: body.interactiveButtons,
      confirmRatePct,
      kpiMet: confirmRatePct > 68,
      flowDigest,
      status: 'active'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'completed').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
