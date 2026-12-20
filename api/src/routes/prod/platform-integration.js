'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_TRACKS = new Set(['health', 'talent']);
const ALLOWED_REPOS = new Set(['R04', 'R06', 'R14', 'R18', 'R19', 'R27', 'R28', 'R33', 'R34', 'R37', 'R39']);
const CLOUD_EVENT_TOPIC = 'com.vitatalent.r39.final_platform_integration_p7_vitatalent_health_.v1';

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const SPEC = {
  featureId: 'R39-F40',
  collection: 'platform_integration_f40',
  eventType: CLOUD_EVENT_TOPIC,
  requiredFields: ['track', 'participatingRepos', 'oidcIssuer'],
  transformCreate: (body) => {
    const track = String(body.track).trim().toLowerCase();
    const oidcIssuer = String(body.oidcIssuer).trim();

    if (!ALLOWED_TRACKS.has(track)) {
      throw httpError(400, 'INVALID_TRACK', `Unsupported integration track: ${track}`);
    }
    if (!oidcIssuer.startsWith('https://')) {
      throw httpError(400, 'INVALID_OIDC_ISSUER', 'oidcIssuer must use HTTPS');
    }
    if (body.standaloneGuarantee === false) {
      throw httpError(
        400,
        'STANDALONE_GUARANTEE_REQUIRED',
        'CHT Core must preserve standalone operation guarantee'
      );
    }
    const hipaaVpcIsolated = body.hipaaVpcIsolated === true;
    if (track === 'health' && !hipaaVpcIsolated) {
      throw httpError(
        403,
        'HIPAA_VPC_REQUIRED',
        'Health track integration requires HIPAA VPC isolation'
      );
    }
    if (!Array.isArray(body.participatingRepos) || body.participatingRepos.length < 1) {
      throw httpError(400, 'INVALID_REPOS', 'At least one participating repo is required');
    }
    const participatingRepos = body.participatingRepos.map((r) => String(r).trim().toUpperCase());
    const invalidRepo = participatingRepos.find((r) => !ALLOWED_REPOS.has(r));
    if (invalidRepo) {
      throw httpError(400, 'UNSUPPORTED_REPO', `Unsupported participating repository: ${invalidRepo}`);
    }

    const sdkContractDigest = crypto
      .createHash('sha256')
      .update(`${track}:${oidcIssuer}:${participatingRepos.slice().sort().join(',')}`)
      .digest('hex');

    return {
      track,
      participatingRepos,
      oidcIssuer,
      sdkPackage: '@vitatalent/r39-cht-sdk',
      contractVersion: 'contracts.platform.sdk.p1_p8.v1',
      cloudEventTopic: CLOUD_EVENT_TOPIC,
      standaloneGuarantee: true,
      hipaaVpcIsolated,
      sdkContractDigest,
      status: 'integrated'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'verified').trim()
  })
};

module.exports = {
  SPEC,
  CLOUD_EVENT_TOPIC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
