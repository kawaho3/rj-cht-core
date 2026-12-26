# Engineering Incident & Root-Cause Audit Catalog

This catalog records concrete systemic defects identified during the live repository and PR audit of `kawaho3/rj-cht-core` (base `main` `4e4147206ec77e3e1937404353e5f64303950cae`), along with permanent prevention controls.

## INC-001: Volatile In-Memory Adapters in Prototype Feature Routes
- **Root Cause:** Early prototype feature adapters stored state in process-local `new Map()` / `[]` structures instead of persisting to CHT Core's `api/src/db.js` CouchDB/PouchDB databases and SQL migrations, causing complete data loss on process restart and horizontal-scaling divergence.
- **Prevention Control:** Layer 1 mandates live `api/src/db.js` repository classes (`db.medic`, `db.vault`, `db.medicLogs`) and `api/migrations/*.sql` (`CREATE TABLE IF NOT EXISTS`) on every production feature.

## INC-002: Spoofable Identity & Role Headers (`x-tenant-id`, `x-actor-roles`, `x-actor-permissions`)
- **Root Cause:** Prototype routes trusted raw client-supplied `x-tenant-id` or `x-org-id` headers without verifying server-side credentials (API key SHA-256 hash in DB, HMAC-signed Bearer token via validated env secret, or CouchDB `/_session`).
- **Prevention Control:** Centralized fail-closed `api/src/middleware/fail-closed-auth-guard.js` + automated static check in `scripts/ci/verify-pr-evidence.mjs` blocking raw spoofable header trust in API handlers.

## INC-003: Missing Optimistic Locking, Idempotency & Per-Tenant Rate/Circuit Controls
- **Root Cause:** Mutating endpoints lacked `Idempotency-Key` deduplication, `expectedVersion` optimistic concurrency (`409 Conflict`), per-tenant sliding-window circuit breakers, and per-tenant token-bucket rate limiters (`429`).
- **Prevention Control:** Layer 2 production runtime (`api/src/services/prod-runtime.js`) enforces all four controls across every production batch.

## INC-004: Unmounted / Missing Interactive UI Pages
- **Root Cause:** Backend routes were added without mounted interactive CRUD UI pages in `webapp/src/ts/app-routing.module.ts`, leaving features unreachable from the application UI.
- **Prevention Control:** Layer 4 requires a mounted interactive Angular CRUD page + `webapp/tests/` spec per 5-feature batch.

## INC-005: Duplicate PR Risk Without Live GitHub API Check
- **Root Cause:** Open upstream PRs (`#23` Issue #7, `#25` R39-F01, `#26` R39-F02, `#30` R39-F03) existed concurrently with roadmap batching.
- **Prevention Control:** Every batch checks live paginated GitHub API issues and PRs before execution and records all upstream PRs in `artifacts/rj-cht-core_prod_queue.md`.
