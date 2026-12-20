'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const computeSoundex = (name) => {
  const cleaned = String(name || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (!cleaned) {
    return '0000';
  }
  const map = {
    B: '1', F: '1', P: '1', V: '1',
    C: '2', G: '2', J: '2', K: '2', Q: '2', S: '2', X: '2', Z: '2',
    D: '3', T: '3',
    L: '4',
    M: '5', N: '5',
    R: '6'
  };
  let code = cleaned[0];
  let prev = map[cleaned[0]] || '';
  for (let i = 1; i < cleaned.length && code.length < 4; i += 1) {
    const mapped = map[cleaned[i]] || '';
    if (mapped && mapped !== prev) {
      code += mapped;
    }
    prev = mapped;
  }
  return code.padEnd(4, '0');
};

const SPEC = {
  featureId: 'R39-F60',
  collection: 'patient_dedup_f60',
  eventType: 'com.vitatalent.r39.phonetic_biometric_fuzzy_patient_deduplicator.v1',
  requiredFields: ['patientARef', 'patientBRef', 'patientName', 'householdId', 'dob', 'duplicateRatePct'],
  transformCreate: (body) => {
    const patientARef = String(body.patientARef).trim();
    const patientBRef = String(body.patientBRef).trim();
    const patientName = String(body.patientName).trim();
    const householdId = String(body.householdId).trim();
    const dob = String(body.dob).trim();
    const duplicateRatePct = Number(body.duplicateRatePct);
    const matchScore = Number(body.matchScore === undefined ? 0.92 : body.matchScore);

    if (body.rawBiometricStored === true) {
      throw httpError(
        403,
        'RAW_BIOMETRIC_FORBIDDEN',
        'Zero raw biometric storage policy violated; only hashed vectors allowed'
      );
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) {
      throw httpError(400, 'INVALID_DOB', 'dob must be YYYY-MM-DD');
    }
    if (!Number.isFinite(matchScore) || matchScore < 0 || matchScore > 1) {
      throw httpError(400, 'INVALID_MATCH_SCORE', 'matchScore must be between 0 and 1');
    }
    if (!Number.isFinite(duplicateRatePct) || duplicateRatePct < 0 || duplicateRatePct > 100) {
      throw httpError(400, 'INVALID_DUPLICATE_RATE', 'duplicateRatePct must be between 0 and 100');
    }

    const soundexCode = computeSoundex(patientName);
    const compoundHouseholdDobKey = `${householdId}:${dob}:${soundexCode}`;
    const dedupDigest = crypto
      .createHash('sha256')
      .update(`${patientARef}:${patientBRef}:${compoundHouseholdDobKey}`)
      .digest('hex');

    return {
      patientARef,
      patientBRef,
      soundexCode,
      compoundHouseholdDobKey,
      matchScore,
      duplicateRatePct,
      rawBiometricStored: false,
      kpiMet: duplicateRatePct < 1.5,
      dedupDigest,
      status: matchScore >= 0.85 ? 'candidate_duplicate' : 'distinct'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'merged_verified').trim()
  })
};

module.exports = {
  SPEC,
  computeSoundex,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
