'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_INCIDENTS = new Set(['flood', 'earthquake', 'cyclone', 'heatwave', 'epidemic']);

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F72',
  collection: 'disaster_mass_broadcast_f72',
  eventType: 'com.vitatalent.r39.disaster_flood_offline_mass_broadcast_mode.v1',
  requiredFields: ['incidentType', 'affectedRegion', 'recipientCount', 'deliveryMinutes', 'messageLanguages'],
  transformCreate: (body, ctx) => {
    const incidentType = String(body.incidentType).trim().toLowerCase();
    const affectedRegion = String(body.affectedRegion).trim();
    const recipientCount = Number(body.recipientCount);
    const deliveryMinutes = Number(body.deliveryMinutes);

    if (!ALLOWED_INCIDENTS.has(incidentType)) {
      throw httpError(400, 'INVALID_INCIDENT_TYPE', 'incidentType must be a supported disaster category');
    }
    if (!Number.isInteger(recipientCount) || recipientCount < 1) {
      throw httpError(400, 'INVALID_RECIPIENT_COUNT', 'recipientCount must be a positive integer');
    }
    if (!Number.isFinite(deliveryMinutes) || deliveryMinutes <= 0) {
      throw httpError(400, 'INVALID_DELIVERY_MINUTES', 'deliveryMinutes must be a positive number');
    }
    if (!Array.isArray(body.messageLanguages) || body.messageLanguages.length === 0) {
      throw httpError(400, 'INVALID_LANGUAGES', 'messageLanguages must be a non-empty array');
    }

    const messageLanguages = body.messageLanguages.map((l) => String(l).trim()).filter(Boolean);
    const compactSmsFallback = body.networkCongested === true;
    const broadcastDigest = crypto
      .createHash('sha256')
      .update(`${ctx.tenantId}:${incidentType}:${affectedRegion}:${recipientCount}:${messageLanguages.join(',')}`)
      .digest('hex');

    return {
      incidentType,
      affectedRegion,
      recipientCount,
      deliveryMinutes,
      messageLanguages,
      compactSmsFallback,
      carrierQueue: 'priority_emergency',
      kpiMet: deliveryMinutes < 5,
      broadcastDigest,
      status: 'dispatched'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'all_clear_sent').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
