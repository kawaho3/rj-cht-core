'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_TRANSPORTS = new Set(['wifi_direct', 'ble_mesh', 'mdns']);

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F49',
  collection: 'p2p_mesh_sync_f49',
  eventType: 'com.vitatalent.r39.peer_to_peer_wifi_direct_ble_mesh_sync.v1',
  requiredFields: ['peerDeviceId', 'transport', 'docsSynced', 'syncDurationMs'],
  transformCreate: (body, ctx) => {
    const peerDeviceId = String(body.peerDeviceId).trim();
    const transport = String(body.transport).trim().toLowerCase();
    const docsSynced = Number(body.docsSynced);
    const syncDurationMs = Number(body.syncDurationMs);

    if (!ALLOWED_TRANSPORTS.has(transport)) {
      throw httpError(400, 'INVALID_TRANSPORT', `Unsupported P2P transport: ${transport}`);
    }
    if (!Number.isInteger(docsSynced) || docsSynced < 0) {
      throw httpError(400, 'INVALID_DOCS_SYNCED', 'docsSynced must be a non-negative integer');
    }
    if (!Number.isFinite(syncDurationMs) || syncDurationMs <= 0) {
      throw httpError(400, 'INVALID_SYNC_DURATION', 'syncDurationMs must be a positive number');
    }
    if (body.supervisorQrPinVerified !== true) {
      throw httpError(
        403,
        'SUPERVISOR_QR_PIN_REQUIRED',
        'Supervisor QR pin verification is required to prevent pairing spoofing'
      );
    }
    if (body.ephemeralMtlsCert === false) {
      throw httpError(403, 'MTLS_CERT_REQUIRED', 'Ephemeral R08 mTLS peer certificate is required');
    }

    const peerCertFingerprint = crypto
      .createHash('sha256')
      .update(`${ctx.tenantId}:${peerDeviceId}:${transport}:${docsSynced}`)
      .digest('hex');

    return {
      peerDeviceId,
      transport,
      docsSynced,
      syncDurationMs,
      supervisorQrPinVerified: true,
      ephemeralMtlsCert: true,
      kpiMet: docsSynced >= 500 && syncDurationMs < 12000,
      peerCertFingerprint,
      status: 'synced'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'reconciled').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
