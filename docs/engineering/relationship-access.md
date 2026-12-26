# Enforcing feature relationships

Read [shared deployment](production-runtime.md) before enabling. Install
`api/config/prod/rebac-isolation.json` in the reviewed policy. Use an independent
relationship_admin for grants and a relationship_reviewer for revocation.
Keep privileged roles separate. Confirm no one has both a privileged role and
unreviewed access to an end user's account. Release first to an isolated tenant.

## Authorization boundary

When installed, every other feature using createFeatureRouter requires an
active relationship in addition to its existing roles. The catalog exposes
role-filtered metadata. Native APIs outside that router need their own enforcement.
Set `rebac` explicitly on sensitive feature policies to `local` or `authzed`.
An explicit setting fails startup if the relationship module is absent.
Grants made by the old draft with random IDs require reapproval. They cannot
authorize operations through the new scoped lookup.

Open `/prod/features/r39-f09`. Set subject to the signed actor ID, objectType
to the feature slug and objectId to the exact resource ID. Use * only for an
approved collection grant. Collection grants cover list, ledger, stream, create
and all items within the granted permissions. A record-only grant allows direct
access within its scope. The shared list screen requires a collection grant.
The authenticated tenant controls scope. Self-grants are denied.

| Relationship | Operations subject to the feature's own role policy |
| --- | --- |
| viewer | Read |
| clinician | Read and update |
| editor | Read, update and create |
| supervisor, owner, admin | Read, update, create and delete |

The alias is `/api/v2/rj_cht_core/r22-authzed-rebac-tenant-isolation`. Use a new
idempotency key per mutation, reuse it on retry and send the current version for
revocation. Identical scopes share a deterministic tenant-bound ID. A revoked
or deleted scope stays retired. Check for broader collection grants before signing
off revocation. Writes check and lock the grant before replay. Streams recheck
access before each page. Already delivered records cannot be recalled.

## Additional Authzed decision

Use HTTPS and set the private origin without a trailing slash in
`CHT_PROD_AUTHZED_URL` and a dedicated service credential in
`CHT_PROD_AUTHZED_TOKEN`. Provision an independently reviewed SpiceDB schema
with feature permissions view, create, edit and remove. Map a user ID to the
SHA-256 hex digest of the canonical JSON array [tenant, actor] and a feature
resource ID to the digest of [tenant, slug, scope]. Run the same mapping in the
relationship provisioner. The local grant and a fully consistent affirmative
CheckPermission response with a revision token are both required. Timeouts,
redirects, invalid answers and outages never authorize. A local grant does not
provision an external relationship. Test external allow, denial and outage before
enabling. Never send tokens or permission payloads to logs.

Back up grants and key versions with the encrypted ledger. To roll back, first
disable access to protected features and stop outstanding requests. Restore
policy, server and database together and check denial using a revoked subject
before restoring traffic. Removing only the policy could widen access.
