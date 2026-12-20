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
  featureId: 'R39-F73',
  collection: 'lab_result_ingest_f73',
  eventType: 'com.vitatalent.r39.r25_automated_lab_result_email_portal_ingest.v1',
  requiredFields: ['labSender', 'ocrReportPayload', 'turnaroundMinutes', 'criticalValueDetected'],
  transformCreate: (body, ctx) => {
    const labSender = String(body.labSender).trim();
    const turnaroundMinutes = Number(body.turnaroundMinutes);
    const criticalValueDetected = body.criticalValueDetected === true;

    if (!body.ocrReportPayload || typeof body.ocrReportPayload !== 'object' || Array.isArray(body.ocrReportPayload)) {
      throw httpError(400, 'INVALID_OCR_PAYLOAD', 'ocrReportPayload must be a JSON object');
    }
    if (!Number.isFinite(turnaroundMinutes) || turnaroundMinutes <= 0) {
      throw httpError(400, 'INVALID_TURNAROUND', 'turnaroundMinutes must be a positive number');
    }

    const patientId = body.patientId ? String(body.patientId).trim() : null;
    const manualMatchQueue = !patientId;
    const fhirDiagnosticReady = !manualMatchQueue;
    const encryptedReport = encryptField(JSON.stringify(body.ocrReportPayload), ctx.encryptionKey);
    const ingestDigest = crypto
      .createHash('sha256')
      .update(`${ctx.tenantId}:${labSender}:${patientId || 'UNMATCHED'}:${encryptedReport.ciphertext}`)
      .digest('hex');

    let status = 'ingested_fhir';
    if (manualMatchQueue) {
      status = 'manual_match_queue';
    } else if (criticalValueDetected) {
      status = 'critical_alert_sent';
    }

    return {
      labSender,
      patientId,
      encryptedReport,
      turnaroundMinutes,
      criticalValueDetected,
      manualMatchQueue,
      fhirDiagnosticReady,
      kpiMet: turnaroundMinutes < 10,
      ingestDigest,
      status
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'chw_acknowledged').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
