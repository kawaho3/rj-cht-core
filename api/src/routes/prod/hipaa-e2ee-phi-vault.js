'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const encryptPhiEnvelope = (phiPayload, encryptionKey) => {
  const key = crypto.createHash('sha256').update(String(encryptionKey)).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const serialized = JSON.stringify(phiPayload);
  const ciphertext = Buffer.concat([cipher.update(serialized, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    ciphertext: ciphertext.toString('base64')
  };
};

const SPEC = {
  featureId: 'R39-F44',
  collection: 'hipaa_e2ee_phi_vault_f44',
  eventType: 'com.vitatalent.r39.r08_client_side_e2ee_phi_hipaa_vpc_pack.v1',
  requiredFields: ['patientRef', 'vpcRegion', 'phiPayload'],
  transformCreate: (body, ctx) => {
    const patientRef = String(body.patientRef).trim();
    const vpcRegion = String(body.vpcRegion).trim().toLowerCase();

    if (!body.phiPayload || typeof body.phiPayload !== 'object' || Array.isArray(body.phiPayload)) {
      throw httpError(400, 'INVALID_PHI_PAYLOAD', 'phiPayload must be a JSON object');
    }
    if (body.hipaaVpcIsolated !== true) {
      throw httpError(403, 'HIPAA_VPC_REQUIRED', 'PHI vault requires HIPAA isolated VPC deployment');
    }
    if (body.baaVerified === false) {
      throw httpError(403, 'HIPAA_BAA_REQUIRED', 'HIPAA BAA verification is required');
    }

    const encryptedEnvelope = encryptPhiEnvelope(body.phiPayload, ctx.encryptionKey);
    const ciphertextDigest = crypto
      .createHash('sha256')
      .update(encryptedEnvelope.ciphertext)
      .digest('hex');

    return {
      patientRef,
      vpcRegion,
      hipaaVpcIsolated: true,
      baaVerified: true,
      dpdpCompliant: body.dpdpCompliant !== false,
      supervisorEscrowWrapped: body.supervisorEscrowWrapped !== false,
      plaintextPhiOnDisk: 0,
      encryptedEnvelope,
      ciphertextDigest,
      status: 'sealed'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'rotated').trim()
  })
};

module.exports = {
  SPEC,
  encryptPhiEnvelope,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
