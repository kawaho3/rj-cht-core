'use strict';

const { digest, fault, identifier } = require('./prod-runtime');
const { ProdPostgresRepository } = require('../repositories/prod-postgres-repository');

const access = new Map([
  ['viewer', ['view']], ['clinician', ['view', 'edit']], ['editor', ['view', 'edit', 'create']],
  ['supervisor', ['view', 'edit', 'create', 'remove']], ['owner', ['view', 'edit', 'create', 'remove']],
  ['admin', ['view', 'edit', 'create', 'remove']]
]);

const resourceKey = (tenant, subject, type, id) => digest([tenant, subject, type, id]);
const resolveGrant = (body, { actorId, tenantId }) => {
  const { subject, relation, objectType, objectId, targetTenantId, resourceId } = body;
  if (!identifier(subject) || !access.has(relation) || !/^[a-z][a-z0-9-]{0,62}$/.test(objectType) ||
      objectType === 'rebac-isolation' || (objectId !== '*' && !identifier(objectId))) {
    throw fault(400, 'INVALID_RELATIONSHIP');
  }
  if (actorId === subject || (targetTenantId !== undefined && targetTenantId !== tenantId)) {
    throw fault(403, 'RELATIONSHIP_FORBIDDEN');
  }
  const id = resourceKey(tenantId, subject, objectType, objectId);
  if (resourceId !== undefined && resourceId !== id) {
    throw fault(400, 'INVALID_RELATIONSHIP_ID');
  }
  return id;
};

// The authority is an operator-configured origin. No request parameter influences
// the destination, the bearer credential, object namespace or consistency level.
const authzed = (origin, token) => {
  if (!origin || !token || /\s/.test(token) || new URL(origin).protocol !== 'https:' ||
      new URL(origin).origin !== origin) {
    throw fault(500, 'INVALID_AUTHZED_CONFIGURATION');
  }
  return async ({ actorId, tenantId }, permission, slug, id) => {
    const res = await fetch(origin + '/v1/permissions/check', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(2000),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({
        consistency: { fullyConsistent: true }, permission,
        resource: { objectType: 'feature', objectId: digest([tenantId, slug, id]) },
        subject: { object: { objectType: 'user', objectId: digest([tenantId, actorId]) } }
      })
    });
    if (!res.ok) {
      throw fault(503, 'AUTHORITY_UNAVAILABLE');
    }
    const decision = await res.json();
    return decision?.permissionship === 'PERMISSIONSHIP_HAS_PERMISSION' &&
      typeof decision.checkedAt?.token === 'string' && Boolean(decision.checkedAt.token.trim());
  };
};

const relationshipCheck = deps => {
  const { slug, policy, policies, pool } = deps;
  if (slug === 'rebac-isolation') {
    return;
  }
  const installed = policies?.['rebac-isolation'];
  if (!installed && policy.rebac === undefined) {
    return;
  }
  const mode = policy.rebac === undefined ? 'local' : policy.rebac;
  if (!installed || !['local', 'authzed'].includes(mode)) {
    throw fault(500, 'INVALID_RELATIONSHIP_POLICY');
  }
  const authority = mode === 'authzed' && authzed(process.env.CHT_PROD_AUTHZED_URL, process.env.CHT_PROD_AUTHZED_TOKEN);
  const grants = new ProdPostgresRepository(deps, {
    featureId: 'R39-F09', collection: 'rebac_incidents_f09'
  }, 'rebac-isolation');
  return async (principal, permission, resource = '*', db = pool) => {
    const { tenantId, actorId } = principal;
    const scopes = resource === '*' ? ['*'] : [resource, '*'];
    for (const scope of scopes) {
      const id = resourceKey(tenantId, actorId, slug, scope);
      let grant;
      try {
        grant = await grants.getResource(tenantId, id, db, db !== pool);
      } catch (err) {
        if (err.code === 'NOT_FOUND') {
          continue;
        }
        throw err;
      }
      if (grant.status === 'active' && grant.subject === actorId && grant.objectType === slug &&
          grant.objectId === scope && access.get(grant.relation)?.includes(permission) &&
          (!authority || await authority(principal, permission, slug, scope))) {
        return;
      }
    }
    throw fault(403, 'RELATIONSHIP_REQUIRED');
  };
};

module.exports = { authzed, resolveGrant, relationshipCheck };
