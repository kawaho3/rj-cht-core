'use strict';

const { expect } = require('chai');
const crypto = require('node:crypto');
const {
  canonical, digest, encryptField, decryptField, keyContext, buildCloudEvent, verifyCloudEvent, withFeatureKey
} = require('../../src/services/prod-runtime');
const { readConfiguration } = require('../../src/services/prod-foundation');
const { pagination, transition, descriptor, validateBody, initialRecord } =
  require('../../src/routes/prod/create-feature-router');
const { signBearerToken, verifyBearerToken, hashApiKey } = require('../../src/middleware/fail-closed-auth-guard');
const { validateMigrationSql } = require('../../src/repositories/prod-postgres-migration-runner');

describe('Shared feature contracts', () => {
  const secret = () => crypto.randomBytes(32).toString('hex');
  const keys = { first: secret(), second: secret() };
  const ring = { active: 'first', keys };
  const ctx = keyContext(ring, 'team', 'forms', 'one');
  const spec = { featureId: 'R39-F04', collection: 'forms', requiredFields: ['title'] };
  const policy = {
    fields: { title: 'string', units: 'number' }, readRoles: ['chw'], writeRoles: ['chw'],
    initial: ['draft'], deleteRoles: ['supervisor'],
    transitions: [{ from: 'draft', to: 'reviewed', roles: ['supervisor'] }]
  };

  it('authenticates tenant, collection, ID, key version and tag, including after key rotation', () => {
    const envelope = encryptField('fixture', ctx);
    expect(decryptField(envelope, { ...ctx, active: 'second' })).to.equal('fixture');
    for (const field of ['tenantId', 'collection', 'resourceId']) {
      expect(() => decryptField(envelope, { ...ctx, [field]: 'another' })).to.throw();
    }
    for (const field of ['tag', 'iv', 'kid', 'ciphertext']) {
      expect(() => decryptField({ ...envelope, [field]: 'invalid' }, ctx)).to.throw();
    }
    expect(() => decryptField(envelope, { ...ctx, keys: { second: keys.second } })).to.throw();
    expect(encryptField('fixture', ctx).iv).not.to.equal(envelope.iv);
  });

  it('provides scoped transform keys compatible with signing and protected fields', () => {
    const value = withFeatureKey(ctx, key => ({
      envelope: encryptField('value', key),
      mac: crypto.createHmac('sha256', key).update('one').digest('hex')
    }));
    expect(decryptField(value.envelope, ctx)).to.equal('value');
    expect(value.mac).to.have.length(64);
    expect(() => encryptField('value', keys.first)).to.throw();
  });

  it('signs stable events and rejects cross-feature or tenant replay and tampering', () => {
    const event = buildCloudEvent('R39-F04', 'team', 'save', { b: 2, a: [1] }, keys.first);
    const reordered = { ...event, data: { a: [1], b: 2 } };
    expect(verifyCloudEvent(reordered, keys.first, 'team', 'R39-F04')).to.equal(true);
    expect(verifyCloudEvent(event, keys.first, 'other', 'R39-F04')).to.equal(false);
    expect(verifyCloudEvent(event, keys.first, 'team', 'R39-F05')).to.equal(false);
    expect(verifyCloudEvent({ ...event, data: {} }, keys.first)).to.equal(false);
    expect(verifyCloudEvent({ ...event, signatureHmacSha256: 'x' }, keys.first)).to.equal(false);
    expect(digest(event)).to.equal(digest(reordered));
    expect(() => canonical(JSON.parse('{"a":{"constructor":1}}'))).to.throw();
    expect(() => canonical(Array.from({ length: 40 }).reduce(v => [v], []))).to.throw();
  });

  it('rejects ambiguous or weak configuration and distinguishes the disabled deployment', () => {
    const env = { CHT_PROD_DATABASE_URL: 'postgres://localhost/test', CHT_PROD_KEYRING: JSON.stringify(ring),
      CHT_PROD_POLICIES: '{}', CHT_AUTH_SIGNING_SECRET: secret(), CHT_PROD_API_KEY_PEPPER: secret() };
    expect(readConfiguration({})).to.equal(null);
    expect(readConfiguration(env).ring.active).to.equal('first');
    for (const key of Object.keys(env)) {
      expect(() => readConfiguration({ ...env, [key]: '' })).to.throw();
    }
    expect(() => readConfiguration({ ...env, CHT_PROD_API_KEY_PEPPER: keys.first })).to.throw();
    expect(() => hashApiKey('key', 'short')).to.throw();
  });

  it('rejects nonnumeric and excessive expiry, invalid identities and bad signatures', () => {
    const actor = { actorId: 'a', tenantId: 'team', roles: ['chw'] };
    const verify = extra => verifyBearerToken(signBearerToken({ ...actor, ...extra }, keys.first), keys.first);
    expect(verify({}).tenantId).to.equal('team');
    for (const exp of [0, 'tomorrow', null, Date.now()]) {
      expect(verify({ exp })).to.equal(null);
    }
    expect(verify({ tenantId: 'a::b' })).to.equal(null);
    expect(verifyBearerToken(signBearerToken(actor, keys.first), keys.second)).to.equal(null);
  });

  it('checks schema, immutable identity, transitions and least privilege', () => {
    expect(descriptor(spec, 'forms', policy).writeRoles).to.deep.equal(['chw']);
    expect(() => descriptor(spec, 'forms', { ...policy, writeRoles: [] })).to.throw();
    expect(() => validateBody({ title: 'ok', units: 0 }, policy, spec.requiredFields)).not.to.throw();
    for (const body of [[], {}, { title: false }, { title: '  ' }, { title: 'ok', actorId: 'a' }]) {
      expect(() => validateBody(body, policy, spec.requiredFields)).to.throw();
    }
    const approve = (role, state) => transition(policy, { roles: [role] }, { status: state }, 'reviewed');
    expect(approve('supervisor', 'draft').status).to.equal('reviewed');
    expect(() => approve('chw', 'draft')).to.throw('TRANSITION_FORBIDDEN');
    expect(() => approve('supervisor', 'closed')).to.throw('INVALID_TRANSITION');
  });

  it('requires explicit policy for transforms without a state and rejects attempted overrides', () => {
    const configured = { ...policy, initialStatus: 'draft' };
    expect(initialRecord({ bytes: 3 }, configured)).to.deep.equal({ bytes: 3, status: 'draft' });
    expect(() => initialRecord({}, policy)).to.throw('INVALID_INITIAL_STATE');
    expect(() => initialRecord({ status: 'approved' }, configured)).to.throw('INVALID_INITIAL_STATE');
    expect(() => initialRecord({ status: null }, configured)).to.throw('INVALID_INITIAL_STATE');
    expect(() => descriptor(spec, 'forms', { ...configured, initialStatus: 'approved' })).to.throw();
    expect(() => descriptor(spec, 'forms', { ...configured, fields: [] })).to.throw();
  });

  it('bounds cursors and rejects SQL migrations with the wrong table or missing tombstones', () => {
    expect(pagination({ limit: '100', cursor: 'a' })).to.deep.equal({ limit: 100, cursor: 'a' });
    for (const limit of ['0', '101', '3.1', ['2']]) {
      expect(() => pagination({ limit })).to.throw();
    }
    expect(() => pagination({ cursor: 'a' }, true)).to.throw();
    expect(validateMigrationSql('002_r39_f01_forms.sql', 'CREATE TABLE IF NOT EXISTS unrelated (id TEXT)'))
      .not.to.be.empty;
  });
});
