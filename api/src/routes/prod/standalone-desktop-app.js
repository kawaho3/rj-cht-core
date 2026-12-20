'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_PLATFORMS = new Set(['win32', 'darwin', 'linux']);
const ALLOWED_KEYCHAINS = new Set(['keychain', 'credential_manager', 'libsecret']);
const IPC_PREFIX = 'invoke://local/standalone_desktop_app_cht_core_field_hub_offlin';

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F39',
  collection: 'desktop_sync_state_f39',
  eventType: 'com.vitatalent.r39.standalone_desktop_application.v1',
  requiredFields: ['deviceId', 'platform', 'lastSeq', 'keychainProvider'],
  transformCreate: (body, auth) => {
    const deviceId = String(body.deviceId).trim();
    const platform = String(body.platform).trim().toLowerCase();
    const keychainProvider = String(body.keychainProvider).trim().toLowerCase();
    const lastSeq = Number(body.lastSeq);
    const connectedPhones = Number(body.connectedPhones || 0);

    if (!ALLOWED_PLATFORMS.has(platform)) {
      throw httpError(400, 'INVALID_PLATFORM', `Unsupported desktop platform: ${platform}`);
    }
    if (!ALLOWED_KEYCHAINS.has(keychainProvider)) {
      throw httpError(400, 'INVALID_KEYCHAIN_PROVIDER', `Unsupported OS keychain: ${keychainProvider}`);
    }
    if (!Number.isInteger(lastSeq) || lastSeq < 0) {
      throw httpError(400, 'INVALID_SYNC_SEQ', 'lastSeq must be a non-negative integer');
    }
    if (!Number.isInteger(connectedPhones) || connectedPhones < 0 || connectedPhones > 250) {
      throw httpError(400, 'INVALID_CONNECTED_PHONES', 'connectedPhones must be between 0 and 250');
    }

    const pendingOps = Array.isArray(body.pendingOps) ? body.pendingOps : [];
    const pendingOpsDigest = crypto
      .createHash('sha256')
      .update(JSON.stringify(pendingOps))
      .digest('hex');
    const deviceFingerprint = crypto
      .createHash('sha256')
      .update(`${auth.tenantId}:${deviceId}:${platform}:${keychainProvider}`)
      .digest('hex');

    return {
      deviceId,
      platform,
      lastSeq,
      keychainProvider,
      airGappedMode: body.airGappedMode !== false,
      encryptionAlgorithm: 'sqlcipher-aes-256-gcm',
      contractVersion: 'contracts.desktop.shell.v1',
      ipcChannel: `${IPC_PREFIX}/${deviceId}`,
      deviceFingerprint,
      pendingOpsCount: pendingOps.length,
      pendingOpsDigest,
      connectedPhones,
      hubReady: connectedPhones >= 0,
      status: 'active'
    };
  },
  transformUpdate: (body) => ({
    lastSeq: body.lastSeq !== undefined ? Math.max(0, Number(body.lastSeq)) : undefined,
    status: String(body.status || 'synced').trim()
  })
};

module.exports = {
  SPEC,
  IPC_PREFIX,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
