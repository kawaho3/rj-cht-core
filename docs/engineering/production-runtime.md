# Operating the shared feature runtime

PR #33 provides the shared service for #20 and #21. Each feature still needs an installed module, a reviewed policy, a matching migration and its own acceptance evidence. Use #34 for the branch inventory and #124 for integration order. No feature or new payment flow is enabled by default.

## Deploy to staging

1. Back up PostgreSQL, the private CHT vault, key versions and the deployed policy together. Rehearse restoration with synthetic records. Use an isolated PostgreSQL database or owned schema with a trusted search path, verified TLS, no public write access and permission to create the migration tables. Provision the private vault. Do not replicate its documents to clients.
2. Inject the following through the deployment secret manager. Never supply these values to the webapp, version control, logs or issue bodies.

| API environment variable | Required value when enabled |
| --- | --- |
| `CHT_PROD_DATABASE_URL` | PostgreSQL connection URI for this environment. Plan for ten pooled connections per API process. |
| `CHT_PROD_KEYRING` | JSON object with an `active` key ID and `keys` mapping key IDs to distinct randomly generated secrets. Keep old versions for existing records, retries and restore points. |
| `CHT_AUTH_SIGNING_SECRET` | A separate random signing secret for short-lived service tokens and events. Rotate with clients and archive the verification material for historical events. |
| `CHT_PROD_API_KEY_PEPPER` | Independent pepper for asynchronous scrypt lookup. Reissue pre-release HMAC credentials when enabling this revision. |
| `CHT_PROD_POLICIES` | JSON object keyed by installed route filename without extension. An empty object exposes no features. |

Generate each secret independently from at least 32 random bytes. Use the same versions on every replica. Missing, reused or malformed secret values abort configured startup. Leave all five variables unset to run the existing CHT application without the shared service.

3. Run a single canary API instance. Startup acquires a PostgreSQL transaction lock, applies the shared schema and installed numbered feature SQL files, verifies their recorded checksums and probes the vault. Keep applied SQL immutable. Do not switch existing experimental plaintext rows or old SHA-only credential documents into this service. Convert and verify them offline with their original application and key material first.
4. For each enabled slug define `fields` (name to string, number, boolean, object or array), `readRoles`, `writeRoles`, `deleteRoles`, `initial`, and `transitions` (from, to and roles). Include every required field. For a transform with no status, explicitly set `initialStatus` to a member of `initial`. This applies to F05 and F08. The setting cannot override a status supplied by the module. Every actor also needs read permission. Validate business constraints in the domain module. Use the exact reviewed `alias` if required. See the executable example in `tests/prod-foundation/contract.js`. The example module is test-only.
5. Enable `prod_features` in CHT settings for the navigation link. Open `/prod/features` and select a permitted feature. The server filters the catalog. The shared editor handles scalar input and approved state changes. Nested inputs need a dedicated screen. Offline devices can show cached feature names only. Retry a transient write with its original key before leaving the screen.

## Identity and requests

Serve only behind the configured trusted CHT proxy. Block direct access to the API port. An authenticated CHT account must have exactly one active facility and server-side roles. Here the facility is the tenant. Multi-facility access needs an explicit membership policy before enablement. Cookie writes require the same-site application header `X-CHT-Request: 1`. Restrict credentialed cross-origin access at the gateway.

Service tokens use the server signing helper with tenantId, actorId, roles and a bounded numeric expiry. The independent API-key path reads a private `prod_api_key` record keyed by `makeApiKeyId(await hashApiKey(rawKey, pepper))` with tenantId, actorId, roles, revoked set to false and an optional ISO expiresAt. Generate high-entropy keys, keep only the digest, set expiry and revoke the record when access ends. Send exactly one credential per request. Per-process limits allow 30 API-key attempts per peer and 20 event verifications per actor in ten seconds. Reserve memory for four concurrent scrypt operations and respect Retry-After.

Use `GET /api/v2/prod/catalog` and then `/api/v2/prod/<slug>`. Supply JSON and a fresh random `Idempotency-Key` for a new write. A retry must preserve actor, roles, method, resource and body. POST creates. PUT takes expectedVersion and status. DELETE takes expectedVersion. A 409 needs reconciliation or a refresh. Respect Retry-After on 429 and transient circuit failures. Replay receipts expire after 24 hours. Use a stable resource ID for longer retry horizons.

## Recovery and verification

PostgreSQL commits the encrypted snapshot, replay response, usage unit and signed event together. The private vault projection is asynchronous. Monitor the oldest pending row and attempts in `prod_events` where delivered_at is null. Investigate a conflicting receipt before retrying. Never modify the original event or reissue a business write to repair projection. A client can resume the bounded stream at the last delivered ledger sequence with Last-Event-ID.

On a failed rollout block writes at the gateway, drain or record pending deliveries, disable navigation and stop the new instances. Roll back the application and policy together, keeping tables, vault and old keys. Reconcile sequence numbers and counts before replay. Restore all stores from the same backup point only after accounting for newer accepted writes. Never drop a live schema as a rollback.

Run `bash tests/prod-foundation/verify.sh` with Docker Compose and free local ports 5455 and 5984. It uses disposable volumes. For an existing **disposable loopback** pair set CHT_PROD_DATABASE_URL, CHT_PROD_TEST_COUCH_URL and COUCH_URL, then run `node_modules/.bin/mocha --forbid-only --forbid-pending tests/prod-foundation/live.spec.js`. The runner creates and removes an isolated PostgreSQL schema and a randomly named vault. Never point it at customer data. A passing contract does not establish a working clinical flow. Test the installed feature and actual CHT account in staging before rollout.

## Upgrade the browser assets and audit writer together

Deploy the complete generated static directories as a single release. The webapp resolves the CHT session and replication before it requests the application chunk. The workspace loads on navigation. The standalone cht-form element registers before it requests widgets and requests them on the first complete form. Serve all numbered chunks alongside the entry files. Retain the previous release until old clients refresh their service worker. Roll back the whole directory as a unit if an asset is unavailable. Test with a new profile, then with the network disconnected after a successful sync.

The audit writer serializes intersecting batches per process. Other replicas use bounded revision retries and compare persisted history before accepting an existing archive. An unconfirmed write emits a redacted error. Reconcile the audit database against source revisions before resuming a rollout after such an error. No change to the ten-entry page layout is required. See the [dependency review](dependency-review.md) for remaining package risks.
