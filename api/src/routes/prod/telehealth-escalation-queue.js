'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_URGENCIES = new Set(['critical', 'urgent', 'routine']);
const ALLOWED_NETWORKS = new Set(['2g', '3g', '4g', 'wifi']);

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F50',
  collection: 'telehealth_queue_f50',
  eventType: 'com.vitatalent.r39.r27_low_bandwidth_telehealth_escalation_queue.v1',
  requiredFields: ['patientRef', 'urgency', 'networkTier', 'connectLatencyMs'],
  transformCreate: (body) => {
    const patientRef = String(body.patientRef).trim();
    const urgency = String(body.urgency).trim().toLowerCase();
    const networkTier = String(body.networkTier).trim().toLowerCase();
    const connectLatencyMs = Number(body.connectLatencyMs);

    if (!ALLOWED_URGENCIES.has(urgency)) {
      throw httpError(400, 'INVALID_URGENCY', `Unsupported urgency level: ${urgency}`);
    }
    if (!ALLOWED_NETWORKS.has(networkTier)) {
      throw httpError(400, 'INVALID_NETWORK_TIER', `Unsupported networkTier: ${networkTier}`);
    }
    if (!Number.isFinite(connectLatencyMs) || connectLatencyMs <= 0) {
      throw httpError(400, 'INVALID_CONNECT_LATENCY', 'connectLatencyMs must be a positive number');
    }
    if (body.e2eeWebrtcVerified !== true) {
      throw httpError(403, 'E2EE_WEBRTC_REQUIRED', 'Telehealth escalation requires E2EE WebRTC');
    }
    if (body.patientConsentVerified !== true) {
      throw httpError(403, 'TELEHEALTH_CONSENT_REQUIRED', 'Patient consent is required for telehealth consult');
    }

    const audioOnlyFallback = networkTier === '2g' || body.videoDropped === true;
    const sessionDigest = crypto
      .createHash('sha256')
      .update(`${patientRef}:${urgency}:${networkTier}:${connectLatencyMs}`)
      .digest('hex');

    return {
      patientRef,
      urgency,
      networkTier,
      connectLatencyMs,
      e2eeWebrtcVerified: true,
      patientConsentVerified: true,
      audioOnlyFallback,
      chartPushEnabled: true,
      kpiMet: connectLatencyMs < 3000,
      sessionDigest,
      status: urgency === 'critical' ? 'escalated_immediate' : 'queued'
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
