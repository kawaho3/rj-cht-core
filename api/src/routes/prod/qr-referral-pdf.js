'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');
const { encryptField } = require('../../services/prod-runtime');

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F62',
  collection: 'qr_referral_pdf_f62',
  eventType: 'com.vitatalent.r39.r01_qr_coded_referral_discharge_pdf_packs.v1',
  requiredFields: ['patientRef', 'fhirSummary', 'scanLatencyMs'],
  transformCreate: (body, ctx) => {
    const patientRef = String(body.patientRef).trim();
    const scanLatencyMs = Number(body.scanLatencyMs);

    if (!body.fhirSummary || typeof body.fhirSummary !== 'object' || Array.isArray(body.fhirSummary)) {
      throw httpError(400, 'INVALID_FHIR_SUMMARY', 'fhirSummary must be a JSON object');
    }
    if (!Number.isFinite(scanLatencyMs) || scanLatencyMs <= 0) {
      throw httpError(400, 'INVALID_SCAN_LATENCY', 'scanLatencyMs must be a positive number');
    }

    const encryptedQr = encryptField(JSON.stringify(body.fhirSummary), ctx.encryptionKey);
    const shortCode = crypto
      .createHash('sha256')
      .update(`${ctx.tenantId}:${patientRef}:${encryptedQr.ciphertext}`)
      .digest('hex')
      .slice(0, 8)
      .toUpperCase();
    const qrDigest = crypto
      .createHash('sha256')
      .update(encryptedQr.ciphertext)
      .digest('hex');

    return {
      patientRef,
      shortCode,
      pdfFormat: 'PDF/A-2b',
      scanLatencyMs,
      encryptedQr,
      kpiMet: scanLatencyMs < 1000,
      qrDigest,
      status: 'issued'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'scanned_at_clinic').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
