# Mandatory Feature Implementation, Testing & Verification Guide

This is the contribution standard for humans and AI agents working on [rj-cht-core](https://github.com/kawaho3/rj-cht-core). Keep this issue open. The versioned guide lives in `docs/feature-verification.md`. Apply the same requirements to follow-up fixes. Use synthetic data. Never paste patient data, keys, tokens, cookies, raw webhook bodies or signed checkout links into a PR or CI log.

## 1. Before coding

1. Read [tracker #1](https://github.com/kawaho3/rj-cht-core/issues/1), the exact feature in [#20](https://github.com/kawaho3/rj-cht-core/issues/20) when relevant, the issue comments, existing branches, open PRs, reviews and failed runs. Continue the existing branch for the same scope. Identify the current base SHA and likely conflicts.
2. Trace the user action through the browser, API route, authentication and role checks, shared libraries, Sentinel transitions, CouchDB documents, replication, retries and export. Record which parts are affected. Reuse the existing component and data model. Identify the owner of each external dependency.
3. Turn every acceptance criterion into an observable result, test and named verifier. Include the stored or exported result and the people who must never see it. Record defaults, old records, rollout, migration, rollback and the expected outcome during outages. Resolve ambiguous scope before claiming completion.
4. Reproduce a defect on the old revision. Record the command, revision and failing assertion. Add the smallest test that exposes it. Run it against the fix, with neighboring tests in both orders where shared state is involved, and against current main. Preserve failure logs without secrets.

## 2. Mandatory for every feature

| Check | Evidence to retain |
| --- | --- |
| Complete behavior | Exercise the real entry point with a realistic synthetic record. Verify UI or API output and the persisted document, exported bytes or observable side effect. Reopen or restart and verify again. |
| Tests | Add a focused unit test, a boundary or integration test and an end-to-end acceptance path. A service-only feature can use an authenticated client through the deployed service. Show normal use, a denied or invalid case and a failure or recovery case. Explain any genuinely inapplicable layer and its substitute. |
| Meaningful assertions | Assert values, ownership, counts and absence of unintended writes. Deliberately break the behavior and confirm the test fails for the right reason. A screenshot, HTTP 200, non-null value, coverage number or mock call alone is insufficient. |
| Error behavior | Exercise empty, malformed, missing and oversized input, boundary values and interrupted work. Bound waits. Check safe errors, no sensitive logs, no stale UI and valid retry state. |
| Static checks and dependencies | Run the locked install, patch verification, ESLint, ShellCheck, translation lint, formatting checks, dependency audit, supported runtime checks and production build. Review new packages, permissions, install scripts and license compatibility. Investigate scanner outages. Preserve coverage thresholds. |
| Security | Test least privilege, a different user or tenant, session changes and unauthorized reads and writes. Check input validation, redaction, secret storage and audit trails. Review CodeQL, dependency and workflow scanner findings. Use controlled local fixtures. |
| Compatibility and docs | Test old data, default-off and enabled behavior, upgrades where supported and rollback. Update setup, configuration, examples and troubleshooting. Run the documented commands from a clean checkout. Verify links and generated API docs. |
| Honest implementation | Review new branches for placeholder returns, sample IDs, unconditional success, hardcoded credentials, dummy providers, empty handlers, swallowed errors and tests that assert their own mocks. Verify two different inputs produce their expected distinct outcomes. |
| Review | Run all mandatory gates against the current base. Attach actual results for the tested SHA. Another reviewer repeats the highest-risk path and checks every acceptance criterion. A missing required external test leaves the feature open. |

A documentation-only change still needs link, formatting, example and CI checks. It can explain why application behavior and recovery do not apply. Never substitute a feature checklist for a failing test.

## 3. Additional checks triggered by the change

| Area | Required exercises |
| --- | --- |
| REST, OpenAPI, gRPC or events | Validate paths and methods, required fields, status codes, authentication, types, response schema, payload size, streaming order and terminal errors. Compare with the previous contract and an old client. Version incompatible changes, test migration and validate the generated specification. For protobuf preserve field numbers and reserve retired identifiers. |
| Access, PHI and offline sync | Test two accounts in separate facilities, reassignment while streaming, expired sessions and forged receipts. Interrupt a multi-batch transfer. Validate exact local revisions, purge lists and acknowledgements. Exercise a clean device and restart. Validate the specified client encryption, isolation and recovery with the platform owner before signing off a regulated deployment. |
| Queue, payment, webhook or billing | Race two workers and two identical requests. Change consent and account. Simulate conflicts, lost replies, duplicate or late events and provider downtime. Verify one correct durable outcome, retry only the failed destination and use a real provider test account when required. Never charge a live account. |
| Browser or form | Run admin, webapp, form and relevant WDIO suites. Check minimum and current Chrome, desktop, mobile, both navigation modes, RTL, locales, time zones, permissions, offline recovery and accessibility. Restore browser globals and spies after every test. Verify the submitted field, downloaded PDF or CSV. For voice use a real device for microphone behavior. |
| Performance, resources and concurrency | Define the workload, size, cold or warm state, concurrency and budget before implementation. Compare p95, throughput, memory high-water mark, retries and errors with the base. Test bursts, cancellation, timeouts, resource cleanup and recovery. Fail on absent measurements and missed limits. Repeated reads of one document do not establish production capacity. |
| Deployment, config and infrastructure | Test fresh install, restart, existing data, missing configuration and rollback on a disposable Compose or k3d stack. Check mapped ports, TLS, permissions, retained volumes and images. Test backup and restore plus failover where promised. Never deploy production infrastructure as a PR test. |

## 4. Reproduce locally

Use Node 22.23.4, npm 10.9.x, Git LFS, Chrome, ShellCheck, xsltproc, jq, make and g++. Use the repository root. Linux is the server and container target. Run Docker commands only on a disposable local stack. Stage new suites so tracked-file checks can see them. Fetch main first.

```bash
set -euo pipefail
git fetch origin main
git lfs pull
git lfs fsck
export HUSKY=0 NG_CLI_ANALYTICS=false
export PATH="$PWD/node_modules/.bin:$PATH"
export VERSION="$(node -p 'require("./package.json").version')-rj-ci"
unset COUCH_URL
npm ci --no-audit --no-fund
npm exec --no -- patch-package --error-on-fail
./scripts/build/build-prepare.sh
base=$(git merge-base HEAD origin/main)
git diff --check "$base"
node scripts/ci/review-integrity.js "$base"
node scripts/ci/feature-policy.js "$base"
npm run check:pr
npm run lint
npm run lint-translations
node scripts/ci/dependency-audit.js "$base"
export COUCH_URL=http://admin:pass@localhost:5984/medic-test
npm run test:regressions
npm run unit-shared-lib
npm run unit-api
npm run unit-sentinel
npm run unit-admin
npm run unit-webapp
unset COUCH_URL
npm run build
npm run build-documentation
```

For a focused regression use a fresh process per file. Substitute the affected spec. Do not leave a grep or focus filter in CI.

```bash
UNIT_TEST_ENV=1 ./node_modules/.bin/mocha --fail-zero --forbid-only --forbid-pending api/tests/mocha/middleware/authorization.spec.js
node scripts/ci/run-features.js browser
npm run test-config-default
npm run test-config-covid-19
```

For live-stack checks prepare the locked dependencies and local images first. These commands start services or use local ports. Run the relevant jobs separately with clean state. See `scripts/ci/PR_CHECKLIST.md` for the detailed feature matrix.

```bash
npm run integration-api
npm run integration-all-local
npm run integration-sentinel-local
npm run integration-all-k3d-local
npm run integration-cht-form
npm run wdio-local -- --suite=workflows_1
npm run wdio-default-mobile-local
npm run wdio-performance-local
node scripts/ci/run-features.js instance outpatient
node scripts/ci/run-features.js instance studio
```

Use `instance payments`, `instance sync` and `instance archive` only when the matching implementation exists. If a local prerequisite is unavailable, link a successful equivalent hosted job for the exact merge candidate. Never report an unrun case as passed.

## 5. What failed before and how to prevent it

| Incident | Why it escaped | Reproduction, fix and permanent check |
| --- | --- | --- |
| #19 and #27, green but incomplete builds | The build was restricted to the upstream repository. Translations passed while eight other jobs were skipped. A shared-library runner could accept an empty selection. | Inspect job conclusions and counts. Run the standalone workflow on main. Require each expected group independently, reject zero cases and inject missing, skipped, cancelled and failed jobs into the gate tests. Publishing and release upgrades stay separate. |
| #19 and #27, unreliable browser and cluster tests | A fixed host port collided with another service. A menu label was used as evidence of a completed permissions update. Repeated attempts timed out even when the screenshot showed success. A registry mirror was throttled. | Compare the runner logs, screenshot and API traffic. Share the mapped port between client and cluster. Wait for the precise local settings revision, refresh and check both allowed and denied UI. Test mirror fallback and failure of both sources. |
| #12 and #18, cross-destination retries | Single requests never exercised concurrent saves, revocation or partial acknowledgement. | Race saves, fail a destination and a receipt write, then retry. Verify the winning vault reference and each remaining destination. Reconcile accepted sends before retrying. |
| #13, #15, #22 and #24, installation and state | An isolated happy path missed overlapping reminders, restarts, local edits and workspace boundaries. | Use clean installation and restart, two tenants, time boundaries, opt-out, signature checks and edited data. Compare installed XML and the actual scheduled message. |
| #14, #16 and #17, stale browser state | Leaked browser stubs, hidden tabs, numeric normalization and stale session data were missed by screen-only assertions. | Restore all mocks. Test canceled dictation, late input, Devanagari digits, a multipage PDF and a CSV after changing user scope. Compare submitted or exported values. |
| #23, payment reconciliation | Simple callbacks did not model competing deliveries, stale claims or different link modes. | Reintroducing the old worker failed two tests. Validate link mode, signed bytes, exactly one capture, an unchanged ledger on replay and separate provider test evidence. |
| #25, field sync | Earlier tests supplied browser globals. Benchmarks logged missed targets without failing. | Run first boot alone and after bootstrapper. The old code failed seven device cases. A wrong receipt at 310 ms p95 and 49 reads/s reproduced a false pass. Check all receipts, hard limits and memory. |
| #26, archive durability | A database timeout test never stalled disk writes. Access could change during sync. | A stalled write took 811 ms against a 500 ms limit. The old service failed 14 cases. Stall I/O, revoke before publication, validate signed receipts and compare restored bytes before replay. Require separate infrastructure and encryption evidence. |

The last three rows describe review findings and acceptance tests for their respective feature branches. Check each PR for outstanding work.

## 6. Submission and release

- **Author** supplies the full tested head SHA, issue, exact commands, expected and actual results, before-and-after evidence, migration and rollback, risks, and named owners for gaps. Report counts and skips. Clean logs and rerun after changing code.
- **Reviewer** reads the diff and reproduces the highest-risk failing example. Inspect authorization, side effects, negative paths, contracts, version compatibility and operational limits. Reject superficial assertions, broad suppressions, empty globs, lowered thresholds and changes that remove mandatory jobs.
- **Maintainer** checks the current merge result, reviews and every required job. Diagnose the first failure before rerunning. Do not merge if a required outcome is blocked. Verify the main run after merging. Close completed standalone issues only. Keep master trackers open and check only the verified feature.

Keep the issue, guide, contributor instructions and PR template synchronized. The CI tests guard the agreed sections and evidence fields. Passing automation cannot establish all business rules, provider delivery, physical-device behavior or production readiness.
