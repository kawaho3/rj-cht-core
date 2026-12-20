# Engineering Verification & 4-Layer 100% Completion Standard

## 1. Local & CI Baseline Commands
Every pull request targeting `main` MUST pass all of the following with **0 errors, 0 warnings, 0 skipped tests**:

1. **ESLint (`@medic/eslint-config`):** `0` errors, `0` warnings (`max-len <= 120`).
2. **Mocha + NYC Coverage:** `>= 85%` statements, lines, and functions, emitting a JSON test report (`--reporter json`).
3. **Fail-Closed PR Evidence & Diff Gate:**
   ```bash
   node scripts/ci/verify-pr-evidence.mjs \
     --diff /tmp/pr.diff \
     --test-report /tmp/mocha-report.json
   ```
4. **CHT Core Feature Policy & Quality Gates:**
   ```bash
   node scripts/ci/feature-policy.js 4e4147206ec77e3e1937404353e5f64303950cae
   node --test tests/ci/feature-quality.test.js
   ```
5. **Diff Hygiene:** `git diff --check` (zero trailing whitespace or conflict markers).

## 2. 4-Layer 100% Production Completion Checklist
No feature is complete until all four vertical layers are implemented, wired, and verified:
- **Layer 1 (Persistence):** Normalized CouchDB document models + PostgreSQL `IF NOT EXISTS` SQL migration in `api/migrations/` + live PouchDB/CouchDB repository classes calling `api/src/db.js` (`db.medic`, `db.vault`, `db.medicLogs`). Zero volatile in-memory `Map`/array adapters in production routes.
- **Layer 2 (Domain & Real Crypto):** Real Node `crypto` (`HMAC-SHA256`, `AES-256-GCM`, `SHA-256`, `crypto.timingSafeEqual`). Zero FNV-1a/MD5 placeholders, composite `(tenantId, resourceId)` isolation, per-tenant sliding-window circuit breakers (5 fails / 30s), per-tenant token-bucket rate limiters (`429`), `Idempotency-Key` deduplication, optimistic locking (`409 Conflict`), immutable usage ledgers, CloudEvents 1.0 envelopes, and server-measured latency.
- **Layer 3 (Fail-Closed Auth & Dedicated Validated Routes):** Wired through `api/src/middleware/fail-closed-auth-guard.js` using DB SHA-256 API-key lookup, real CouchDB session lookup, and validated env secrets. Zero spoofable `x-tenant-id`/`x-actor-id`/`x-actor-roles`/`x-actor-permissions` headers and zero hardcoded secrets. Dedicated schema-validated REST route per feature plus exact roadmap slug alias routes.
- **Layer 4 (Mounted Interactive UI & Regression Tests):** Accessible interactive Angular CRUD workspace page mounted in `webapp/src/ts/app-routing.module.ts` wired via authenticated `fetch()`, plus positive and negative tests proving `400`, `401`, `403`, `409`, `429`, `200`, and `201`.

## 3. Master Tracker Safety Rule
NEVER write `Closes #<N>`, `Fixes #<N>`, or `Resolves #<N>` for master tracking issues (`#1`, `#20`, `#21`, `#28`). Always reference `Part of #<tracker> (<FEATURE_IDs>)`.
