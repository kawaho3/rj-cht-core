# Repository engineering and security controls

Use [the shared runtime guide](production-runtime.md) for secrets, persistence and recovery and [the verification checklist](verification.md) for feature delivery.

* `scripts/ci/review-integrity.js` checks the PR evidence fields, current head, required checklist and regression cases. Review the logs and saved results as well.
* `scripts/ci/verify-pr-evidence.mjs` can inspect an exported PR body, a unified diff and JSON counters. The shared workflow passes a diff and test report. The separate review-integrity job owns live PR metadata.
* `.github/workflows/rj-cht-core-verification-gate.yml` runs the database contract and browser tests with read-only access and pinned actions. The final job requires both jobs to succeed.
* `api/src/middleware/fail-closed-auth-guard.js` resolves credentials server-side and checks identity and role scope. Any new feature needs its own permission policy and negative tests.
* CODEOWNERS requests reviews for listed paths. Review requirements and required checks must also be enforced by the repository's active rulesets.

## Maintainer checks

Inspect active branch rules, required checks and bypasses before editing any repository settings. Compare the exact hosted job names to the proposed rules. Preserve existing checks and require an independent reviewer. The standing guide already exists at #28. Keep it open and update it in place. Issue installation and protection scripts are administrative operations and are not deployment steps.
