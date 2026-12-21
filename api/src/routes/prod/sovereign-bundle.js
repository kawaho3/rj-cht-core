'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const IMAGE_DIGEST_RE = /^sha256:[a-f0-9]{64}$/;

const SPEC = {
  featureId: 'R39-F31',
  collection: 'deployment_releases_f31',
  eventType: 'com.vitatalent.r39.air_gapped_sovereign_docker_helm_bundle.v1',
  requiredFields: ['releaseTag', 'helmChartVersion', 'imageDigestSha256', 'sbomJson'],
  transformCreate: (body) => {
    const imageDigestSha256 = String(body.imageDigestSha256).trim().toLowerCase();
    if (!IMAGE_DIGEST_RE.test(imageDigestSha256)) {
      const err = new Error('imageDigestSha256 must match sha256:<64 hex chars>');
      err.status = 400;
      err.code = 'INVALID_IMAGE_DIGEST';
      throw err;
    }
    const sbomSha256 = crypto
      .createHash('sha256')
      .update(JSON.stringify(body.sbomJson))
      .digest('hex');
    return {
      releaseTag: String(body.releaseTag).trim(),
      helmChartVersion: String(body.helmChartVersion).trim(),
      airgappedMode: body.airgappedMode !== false,
      imageDigestSha256,
      sbomSha256,
      status: 'reconciled'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'promoted').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
