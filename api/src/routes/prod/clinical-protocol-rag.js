'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_SOURCES = new Set(['WHO-IMCI', 'WHO-ANC', 'MoH-National', 'WHO-TB', 'WHO-Malaria']);

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F65',
  collection: 'clinical_protocol_rag_f65',
  eventType: 'com.vitatalent.r39.r42_who_national_clinical_protocol_graph_rag.v1',
  requiredFields: ['clinicalQuery', 'guidelineSource', 'citations', 'fidelityScorePct'],
  transformCreate: (body, ctx) => {
    const clinicalQuery = String(body.clinicalQuery).trim();
    const guidelineSource = String(body.guidelineSource).trim();
    const fidelityScorePct = Number(body.fidelityScorePct);

    if (!ALLOWED_SOURCES.has(guidelineSource)) {
      throw httpError(
        400,
        'UNVERIFIED_GUIDELINE_SOURCE',
        'guidelineSource must be a verified WHO or MoH-National guideline'
      );
    }
    if (!Number.isFinite(fidelityScorePct) || fidelityScorePct < 0 || fidelityScorePct > 100) {
      throw httpError(400, 'INVALID_FIDELITY_SCORE', 'fidelityScorePct must be between 0 and 100');
    }
    if (!Array.isArray(body.citations)) {
      throw httpError(400, 'INVALID_CITATIONS', 'citations must be an array');
    }

    const verifiedCitations = body.citations
      .filter((c) => c && typeof c === 'object' && String(c.docId || '').trim() && String(c.section || '').trim())
      .map((c) => ({
        docId: String(c.docId).trim(),
        section: String(c.section).trim()
      }));

    const abstained = verifiedCitations.length === 0;
    const recommendation = abstained
      ? 'ABSTAIN: No verified guideline citation found'
      : String(body.recommendation || `Grounded ${guidelineSource} protocol guidance`).trim();

    const protocolDigest = crypto
      .createHash('sha256')
      .update(`${ctx.tenantId}:${guidelineSource}:${clinicalQuery}:${JSON.stringify(verifiedCitations)}`)
      .digest('hex');

    return {
      clinicalQuery,
      guidelineSource,
      citations: verifiedCitations,
      abstained,
      recommendation,
      fidelityScorePct,
      kpiMet: !abstained && fidelityScorePct > 98,
      protocolDigest,
      status: abstained ? 'abstained' : 'grounded'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'clinician_verified').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
