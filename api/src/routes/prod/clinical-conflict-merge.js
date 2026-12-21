'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_STRATEGIES = new Set(['local', 'remote', 'append_log']);

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F53',
  collection: 'conflict_merge_f53',
  eventType: 'com.vitatalent.r39.field_level_clinical_couchdb_conflict_merge_ui.v1',
  requiredFields: ['docId', 'conflictingRevs', 'fieldResolutions'],
  transformCreate: (body) => {
    const docId = String(body.docId).trim();
    const silentOverwriteCount = Number(body.silentOverwriteCount || 0);

    if (!Array.isArray(body.conflictingRevs) || body.conflictingRevs.length < 2) {
      throw httpError(400, 'INVALID_CONFLICTING_REVS', 'At least two conflicting revisions are required');
    }
    if (
      !body.fieldResolutions ||
      typeof body.fieldResolutions !== 'object' ||
      Array.isArray(body.fieldResolutions) ||
      Object.keys(body.fieldResolutions).length < 1
    ) {
      throw httpError(400, 'INVALID_FIELD_RESOLUTIONS', 'fieldResolutions must be a non-empty JSON object');
    }
    const invalidStrategy = Object.values(body.fieldResolutions).find(
      (v) => !ALLOWED_STRATEGIES.has(String(v).trim().toLowerCase())
    );
    if (invalidStrategy) {
      throw httpError(400, 'INVALID_MERGE_STRATEGY', `Unsupported merge strategy: ${invalidStrategy}`);
    }
    if (!Number.isInteger(silentOverwriteCount) || silentOverwriteCount > 0) {
      throw httpError(
        409,
        'SILENT_OVERWRITE_BLOCKED',
        'Clinical conflict merge prohibits silent overwrite losses'
      );
    }

    const conflictingRevs = body.conflictingRevs.map((r) => String(r).trim());
    const provenanceDiffDigest = crypto
      .createHash('sha256')
      .update(`${docId}:${conflictingRevs.join(',')}:${JSON.stringify(body.fieldResolutions)}`)
      .digest('hex');

    return {
      docId,
      conflictingRevs,
      fieldResolutions: body.fieldResolutions,
      silentOverwriteCount: 0,
      appendLogPreserved: true,
      kpiMet: true,
      provenanceDiffDigest,
      status: 'merged'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'supervisor_approved').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
