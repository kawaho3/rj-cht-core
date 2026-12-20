'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_FORMATS = new Set(['csv', 'json', 'xlsx', 'fhir_bundle']);
const STAGE_TRANSITIONS = {
  imported: new Set(['mapped', 'cancelled']),
  mapped: new Set(['validated', 'cancelled']),
  validated: new Set(['published']),
  published: new Set([]),
  cancelled: new Set([])
};

const SPEC = {
  featureId: 'R39-F19',
  collection: 'onboarding_progress_f19',
  eventType: 'com.vitatalent.r39.zero_friction_importer_interactive_templates.v1',
  requiredFields: ['templateSlug', 'sourceFormat', 'records'],
  transformCreate: (body) => {
    const sourceFormat = String(body.sourceFormat).trim().toLowerCase();
    if (!ALLOWED_FORMATS.has(sourceFormat)) {
      const err = new Error(`Unsupported import sourceFormat: ${sourceFormat}`);
      err.status = 400;
      err.code = 'INVALID_SOURCE_FORMAT';
      throw err;
    }
    if (!Array.isArray(body.records) || body.records.length === 0) {
      const err = new Error('At least one record is required for import');
      err.status = 400;
      err.code = 'EMPTY_IMPORT_RECORDS';
      throw err;
    }
    const importSha256 = crypto
      .createHash('sha256')
      .update(JSON.stringify(body.records))
      .digest('hex');
    return {
      templateSlug: String(body.templateSlug).trim(),
      sourceFormat,
      recordCount: body.records.length,
      stage: 'imported',
      importSha256,
      status: 'imported'
    };
  },
  transformUpdate: (body) => {
    const currentStage = String(body.currentStage || 'imported').trim();
    const nextStage = String(body.nextStage || 'mapped').trim();
    const allowed = STAGE_TRANSITIONS[currentStage];
    if (!allowed || !allowed.has(nextStage)) {
      const err = new Error(`Invalid onboarding transition: ${currentStage} -> ${nextStage}`);
      err.status = 409;
      err.code = 'INVALID_STAGE_TRANSITION';
      throw err;
    }
    return {
      stage: nextStage,
      status: nextStage
    };
  }
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
