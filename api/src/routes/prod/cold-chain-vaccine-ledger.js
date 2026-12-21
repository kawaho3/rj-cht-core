'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F55',
  collection: 'cold_chain_ledger_f55',
  eventType: 'com.vitatalent.r39.cold_chain_vaccine_essential_meds_ledger.v1',
  requiredFields: ['lotNumber', 'antigenOrMed', 'quantityDoses', 'tempCelsius', 'expiryDate'],
  transformCreate: (body) => {
    const lotNumber = String(body.lotNumber).trim();
    const antigenOrMed = String(body.antigenOrMed).trim();
    const quantityDoses = Number(body.quantityDoses);
    const tempCelsius = Number(body.tempCelsius);
    const expiryDate = String(body.expiryDate).trim();
    const stockoutReductionPct = Number(body.stockoutReductionPct || 0);
    const ultraCold = body.ultraCold === true;

    if (!Number.isInteger(quantityDoses) || quantityDoses < 0) {
      throw httpError(400, 'INVALID_QUANTITY', 'quantityDoses must be a non-negative integer');
    }
    if (!Number.isFinite(tempCelsius) || tempCelsius < -80 || tempCelsius > 25) {
      throw httpError(400, 'INVALID_TEMP', 'tempCelsius must be between -80 and 25');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
      throw httpError(400, 'INVALID_EXPIRY_DATE', 'expiryDate must be YYYY-MM-DD');
    }
    if (!Number.isFinite(stockoutReductionPct) || stockoutReductionPct < 0 || stockoutReductionPct > 100) {
      throw httpError(400, 'INVALID_STOCKOUT_PCT', 'stockoutReductionPct must be between 0 and 100');
    }

    const excursionAlert = ultraCold
      ? (tempCelsius < -80 || tempCelsius > -60)
      : (tempCelsius < 2 || tempCelsius > 8);
    const signedSupplyAuditDigest = crypto
      .createHash('sha256')
      .update(`${lotNumber}:${antigenOrMed}:${quantityDoses}:${tempCelsius}:${expiryDate}`)
      .digest('hex');

    return {
      lotNumber,
      antigenOrMed,
      quantityDoses,
      tempCelsius,
      ultraCold,
      excursionAlert,
      expiryDate,
      fefoPolicy: true,
      stockoutReductionPct,
      kpiMet: stockoutReductionPct >= 45,
      signedSupplyAuditDigest,
      status: excursionAlert ? 'quarantined_excursion' : 'in_stock'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'dispensed_fefo').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
