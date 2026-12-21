'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_DEVICES = new Set(['pulse_ox', 'bp_cuff', 'glucometer', 'thermometer']);
const ALLOWED_CERTS = new Set(['FDA', 'CE']);

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F54',
  collection: 'ble_vitals_f54',
  eventType: 'com.vitatalent.r39.bluetooth_ble_vitals_device_auto_capture.v1',
  requiredFields: ['deviceType', 'certification', 'captureLatencyMs', 'readings'],
  transformCreate: (body) => {
    const deviceType = String(body.deviceType).trim().toLowerCase();
    const certification = String(body.certification).trim().toUpperCase();
    const captureLatencyMs = Number(body.captureLatencyMs);

    if (!ALLOWED_DEVICES.has(deviceType)) {
      throw httpError(400, 'INVALID_DEVICE_TYPE', `Unsupported BLE deviceType: ${deviceType}`);
    }
    if (!ALLOWED_CERTS.has(certification)) {
      throw httpError(400, 'UNVALIDATED_DEVICE', `Device must hold FDA or CE certification: ${certification}`);
    }
    if (!Number.isFinite(captureLatencyMs) || captureLatencyMs <= 0) {
      throw httpError(400, 'INVALID_CAPTURE_LATENCY', 'captureLatencyMs must be a positive number');
    }
    if (
      !body.readings ||
      typeof body.readings !== 'object' ||
      Array.isArray(body.readings) ||
      Object.keys(body.readings).length < 1
    ) {
      throw httpError(400, 'INVALID_READINGS', 'readings must be a non-empty JSON object');
    }
    if (body.localOnlyPairing === false) {
      throw httpError(403, 'LOCAL_BLE_PAIRING_REQUIRED', 'BLE vitals capture requires local-only pairing');
    }

    const vitalsDigest = crypto
      .createHash('sha256')
      .update(`${deviceType}:${certification}:${JSON.stringify(body.readings)}`)
      .digest('hex');

    return {
      deviceType,
      certification,
      captureLatencyMs,
      localOnlyPairing: true,
      kpiMet: captureLatencyMs < 2000,
      readings: body.readings,
      vitalsDigest,
      status: 'captured'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'attached_to_chart').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
