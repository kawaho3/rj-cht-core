# Repository Engineering & Security Controls

## In-Repo Automated Controls
1. **`scripts/ci/verify-pr-evidence.mjs`** — Fail-closed PR body, git diff, and JSON test report validator:
   - Blocks missing PR template sections or unchecked checklist items.
   - Blocks `Closes #` / `Fixes #` / `Resolves #` on master tracker issues (`#1`, `#20`, `#21`, `#28`).
   - Blocks `it.skip`, `test.skip`, `describe.skip`, `it.only`, `test.only`, `continue-on-error: true`, and added `TODO`/`FIXME`.
   - Blocks raw spoofable identity/role headers (`x-actor-roles`, `x-actor-permissions`, unverified `x-tenant-id`/`x-actor-id`) in API handlers.
   - Blocks non-cryptographic placeholder hashes (FNV-1a, MD5) used for security primitives.
   - Blocks empty (0 tests), failing (>0 failures), or skipped (>0 skips) JSON test reports.
2. **`.github/workflows/rj-cht-core-verification-gate.yml`** — Hardened two-job GitHub Actions workflow (`rj-cht-core Policy` + `rj-cht-core Verification Gate`) with pinned action SHAs, read-only `pull_request` trigger, `persist-credentials: false`, and `step-security/harden-runner`.
3. **`api/src/middleware/fail-closed-auth-guard.js`** — Centralized fail-closed server-side auth, tenant isolation, and RBAC guard (`401 UNAUTHENTICATED`, `403 TENANT_MISMATCH`, `403 FORBIDDEN_ROLE`, `Cache-Control: no-store`).
4. **`CODEOWNERS`** — Protects `.github/workflows/`, `scripts/ci/`, `ci/`, `docs/engineering/`, `api/src/middleware/fail-closed-auth-guard.js`, `AGENTS.md`, and `CONTRIBUTING.md`.

## Host-Side Branch Protection Activation
Run locally with an authenticated GitHub CLI (`gh auth login`):
```bash
bash ci/protect-main.sh kawaho3/rj-cht-core
bash ci/install-standing-guide.sh kawaho3/rj-cht-core
```
