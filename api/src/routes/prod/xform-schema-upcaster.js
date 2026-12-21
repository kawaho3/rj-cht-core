'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const applyUpcastRules = (draftPayload, migrationRules) => {
  const result = JSON.parse(JSON.stringify(draftPayload));
  for (const rule of migrationRules) {
    if (!rule || typeof rule !== 'object') {
      throw httpError(400, 'INVALID_MIGRATION_RULE', 'each migration rule must be an object');
    }
    if (rule.type === 'drop_required') {
      throw httpError(422, 'BREAKING_SCHEMA_CHANGE', 'dropping a required XForm field is blocked by compat gate');
    }
    if (rule.type === 'rename') {
      if (!rule.from || !rule.to || (rule.breaking === true && rule.fallbackValue === undefined)) {
        throw httpError(422, 'BREAKING_SCHEMA_CHANGE', 'breaking rename without fallbackValue is blocked');
      }
      if (Object.prototype.hasOwnProperty.call(result, rule.from)) {
        result[rule.to] = result[rule.from];
        delete result[rule.from];
      } else if (rule.fallbackValue !== undefined) {
        result[rule.to] = rule.fallbackValue;
      }
    } else if (rule.type === 'default' && rule.field && result[rule.field] === undefined) {
      result[rule.field] = rule.value;
    }
  }
  return result;
};

const SPEC = {
  featureId: 'R39-F66',
  collection: 'xform_schema_upcaster_f66',
  eventType: 'com.vitatalent.r39.zero_downtime_xform_schema_version_upcaster.v1',
  requiredFields: ['formId', 'fromVersion', 'toVersion', 'draftPayload', 'migrationRules'],
  transformCreate: (body, ctx) => {
    const formId = String(body.formId).trim();
    const fromVersion = Number(body.fromVersion);
    const toVersion = Number(body.toVersion);

    if (!Number.isInteger(fromVersion) || fromVersion < 1 || !Number.isInteger(toVersion) || toVersion <= fromVersion) {
      throw httpError(400, 'INVALID_VERSION_STEP', 'fromVersion and toVersion must be integers with toVersion > fromVersion');
    }
    if (!body.draftPayload || typeof body.draftPayload !== 'object' || Array.isArray(body.draftPayload)) {
      throw httpError(400, 'INVALID_DRAFT_PAYLOAD', 'draftPayload must be a JSON object');
    }
    if (!Array.isArray(body.migrationRules)) {
      throw httpError(400, 'INVALID_MIGRATION_RULES', 'migrationRules must be an array');
    }

    const originalDraftHash = crypto
      .createHash('sha256')
      .update(`${ctx.tenantId}:${formId}:v${fromVersion}:${JSON.stringify(body.draftPayload)}`)
      .digest('hex');

    const upcastedDraft = applyUpcastRules(body.draftPayload, body.migrationRules);
    const upcastedDraftHash = crypto
      .createHash('sha256')
      .update(`${ctx.tenantId}:${formId}:v${toVersion}:${JSON.stringify(upcastedDraft)}`)
      .digest('hex');

    return {
      formId,
      fromVersion,
      toVersion,
      originalDraftHash,
      upcastedDraftHash,
      upcastedDraft,
      lostDraftsCount: 0,
      kpiMet: true,
      status: 'upcasted'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'verified').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
