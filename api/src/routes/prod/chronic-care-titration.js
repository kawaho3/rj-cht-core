'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_CONDITIONS = new Set(['HTN', 'DM2', 'HTN+DM2']);

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F78',
  collection: 'chronic_care_titration_f78',
  eventType: 'com.vitatalent.r39.chronic_care_htn_diabetes_longitudinal_titration.v1',
  requiredFields: ['patientRef', 'conditionCode', 'proposedDoseChange', 'sixMoControlLiftPct'],
  transformCreate: (body, ctx) => {
    const patientRef = String(body.patientRef).trim();
    const conditionCode = String(body.conditionCode).trim().toUpperCase();
    const proposedDoseChange = String(body.proposedDoseChange).trim();
    const sixMoControlLiftPct = Number(body.sixMoControlLiftPct);
    const mdSignoffId = body.mdSignoffId ? String(body.mdSignoffId).trim() : null;

    if (!ALLOWED_CONDITIONS.has(conditionCode)) {
      throw httpError(400, 'INVALID_CONDITION', 'conditionCode must be HTN, DM2, or HTN+DM2');
    }
    if (body.autoPrescribe === true) {
      throw httpError(
        403,
        'AUTONOMOUS_RX_FORBIDDEN',
        'Autonomous medication changes are blocked; strict MD signoff is required'
      );
    }
    if (!Number.isFinite(sixMoControlLiftPct) || sixMoControlLiftPct < 0 || sixMoControlLiftPct > 100) {
      throw httpError(400, 'INVALID_LIFT_PCT', 'sixMoControlLiftPct must be between 0 and 100');
    }

    const bpSystolicMmhg = body.bpSystolicMmhg !== undefined ? Number(body.bpSystolicMmhg) : null;
    const hba1cPct = body.hba1cPct !== undefined ? Number(body.hba1cPct) : null;
    if (bpSystolicMmhg !== null && (!Number.isFinite(bpSystolicMmhg) || bpSystolicMmhg < 60 || bpSystolicMmhg > 260)) {
      throw httpError(400, 'INVALID_BP', 'bpSystolicMmhg must be between 60 and 260');
    }
    if (hba1cPct !== null && (!Number.isFinite(hba1cPct) || hba1cPct < 3 || hba1cPct > 20)) {
      throw httpError(400, 'INVALID_HBA1C', 'hba1cPct must be between 3 and 20');
    }

    const status = mdSignoffId ? 'md_signed_active' : 'awaiting_md_signoff';
    const planDigest = crypto
      .createHash('sha256')
      .update(`${ctx.tenantId}:${patientRef}:${conditionCode}:${proposedDoseChange}:${mdSignoffId || 'PENDING'}`)
      .digest('hex');

    return {
      patientRef,
      conditionCode,
      bpSystolicMmhg,
      hba1cPct,
      mdSignoffId,
      proposedDoseChange,
      sixMoControlLiftPct,
      kpiMet: Boolean(mdSignoffId) && sixMoControlLiftPct >= 32,
      planDigest,
      status
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'md_signed_active').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
