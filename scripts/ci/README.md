# scripts/ci

CI helper scripts for CHT Core.

## Feature quality gate

[Feature regression checks](../../.github/workflows/feature-quality.yml) runs on every PR into `main`, on merge groups, on pushes to `main` and on manual runs. The final check requires coverage policy, server, browser and every selected disposable instance to succeed. A missing, cancelled, skipped or failed group blocks the check. Old PRs need a fresh run against the updated base.

### When changing a feature

1. Read [tracker #1](https://github.com/kawaho3/rj-cht-core/issues/1) and the linked issue. For each acceptance criterion identify the visible result, the stored result and who can read or change it. Reproduce the bug before fixing it.
2. Update the relevant test bodies. A title or comment edit does not count. Registered sources need a test edit in their own [feature entry](feature-suites.js). Other JavaScript and TypeScript changes in API, Sentinel, admin, webapp, component, core or shared-library source directories need an edited test in the corresponding area. Core services use API tests. Keep existing regression cases when reorganizing suites.
3. Register new features in [feature-suites.js](feature-suites.js) with their source, Mocha or Chrome specs and any disposable stack script. Add tests for selection and failure in [feature-quality.test.js](../../tests/ci/feature-quality.test.js). Verify the runner actually executes each new suite. A passing test in the same area alone cannot establish business correctness.
4. Show the failing and passing commands in the PR. Use synthetic records, two users where permissions matter and a clean install. Check rejected input, retries, partial writes, concurrent operations and revocation. Compare the final record or export to the expected result. Run the suite alone and with its neighbors.

| Prior failure | Required rehearsal |
| --- | --- |
| A green workflow hid omitted jobs | Exercise the real exit code for a missing, skipped, cancelled and failed dependency. Verify the YAML dependencies and required check name. |
| A payment worker could act on stale state | Check stale queue rows, consent, test versus live link mode, duplicate callbacks and one persisted capture in a synthetic stack. |
| A passing webapp suite supplied another test's browser globals | Run first boot alone and after bootstrapper tests. Resume a multi-batch download. Verify purge acknowledgements in Chrome and progress isolation with two workers. |
| A database timeout test missed a stalled archive write | Delay disk operations and revoke access during a write. Check the response deadline, late cleanup, publication and replay. Verify receipts against files over HTTPS and mutual TLS. |

The last three entries activate as their implementations arrive. Their absence from the checkout is visible in the coverage plan. Removing a previously installed feature with its tests still fails the base comparison. Manual dispatch without a base validates the current checkout only.

### Reproduce locally

Use a disposable checkout, Node 22.23.4, npm 10, Chrome, Git LFS, Docker Compose and the regular build prerequisites. Stage new files so CI can discover them. The server fixture command replaces the generated configuration archive in this checkout.

```bash
set -e
npm ci
export PATH="$PWD/node_modules/.bin:$PATH"
node --test tests/ci/feature-quality.test.js
node scripts/ci/feature-policy.js "$(git merge-base HEAD origin/main)"
export VERSION="$(node -p 'require("./package.json").version')-rj-ci"
unset COUCH_URL
./scripts/build/build-prepare.sh
node scripts/ci/run-features.js browser
CHT_CONFIG_PACK=outpatient-followup ./scripts/build/build-config.sh
COUCH_URL=http://admin:pass@localhost:5984/medic-test node scripts/ci/run-features.js server
node scripts/ci/run-features.js instance outpatient
node scripts/ci/run-features.js instance studio
```

Run the same instance command with `payments`, `sync` or `archive` when present. These use fresh stacks and generated credentials. The archive script runs on a disposable Linux runner with sudo for temporary mount ownership. No production records, provider secrets or real payments belong in PR checks.

### Before merging

Read the [mandatory guide](../../docs/feature-verification.md) and [checklist](PR_CHECKLIST.md). The [combined ruleset](../../.github/rulesets/mandatory-quality.json) supersedes the two individual examples. Keep unrelated branch requirements in force.

Run `node --test tests/ci/verification.test.js` after changing test discovery. A previous comparison missed an extra checkout input that could run the base revision. It also allowed a workspace test command to be replaced, a browser suite to disappear, and an assertion to compare a field with itself. The policy now compares action inputs, retained step order, immutable pins, workspace commands, runner filters and suite membership. Adding a spec in a new browser directory requires registering it in an active suite. The default Chrome matrix must select every tracked default browser spec, and every pattern must match. Stage new files first.

The slow interrupted pull appears in both the general exclusion list and the dedicated replication list. Comparing filenames alone missed removal from the latter. Check the suite that actually runs each case. When changing browser settings, read back the saved setting for each specific control and restore the original user state. When creating an account, match its exact identifier and both documents. For a simulated outage, verify the intended failure and a later successful, durable operation.

### Enforcement on main

The unverified items field accepts only `None` or `None.` once every required outcome is verified. A local pass with an outstanding provider or deployment requirement keeps the PR open.

The [request budget](../../api/src/middleware/request-budget.js) limits each network peer to 1,200 requests per second per API process. It leaves space for a 512-read batch and browser assets. The separate login limits remain in effect. Keep the API behind CHT nginx, which appends its peer to the forwarded address chain. Shared gateways may need capacity planning. Test bursts and recovery with `UNIT_TEST_ENV=1 ./node_modules/.bin/mocha --fail-zero --forbid-only --forbid-pending api/tests/mocha/middleware/request-budget.spec.js`.

The audit regression runs 27 writes against a single record and verifies every revision across three pages. It repeats this with 27 leaves in one replication request, checks rejected rows and races two page rotations. Run `UNIT_TEST_ENV=1 ./node_modules/.bin/mocha --fail-zero --forbid-only --forbid-pending shared-libs/audit/test/index.js`. Audit writes can outlive the HTTP response. Investigate audit failure logs, check database health and reconcile missing entries before declaring recovery. An in-process queue cannot recover work lost on termination.

The required feature matrix owns the form studio and outpatient installations. Their separate workflows remain available for targeted manual runs. A PR runs each installation once. The review check also compares job runners, outputs and step inputs with the base to prevent a gate from evaluating substituted results.

The rule targets only main. Require an up-to-date PR, resolved conversations, an independent approval that expires on new commits, no bypass, no branch deletion or force pushes and five checks from GitHub Actions. Check that another reviewer with write access is available before enabling mandatory approval. In Settings → Rules → Rulesets import the combined definition or add the same checks to the active branch rule. Inspect existing settings before applying changes. A repository administrator can create the ruleset once and confirm effective checks.

```bash
repo=kawaho3/rj-cht-core
gh api "repos/$repo/rulesets" --jq '.[] | [.id, .name, .enforcement]'
# Only if absent
gh api --method POST "repos/$repo/rulesets" --input .github/rulesets/mandatory-quality.json
gh api "repos/$repo/rules/branches/main" --jq '.[] | [.type, .parameters]'
```

| Check | Before | What blocks the change now |
| --- | --- | --- |
| PR quality gate | Eight groups, coverage in NYC and Karma, generated docs and timings. A worker could overwrite another worker's file. | Same groups plus generated API compatibility. Jobs also enforce the additional policy tests, worker completeness and performance ceilings. |
| Feature quality gate | Mapped individual and neighboring feature tests and clean installations. | Preserve the existing gate and review all changed tests independently against the base. Missing installed suites, empty cases or changes without relevant test bodies fail. |
| Review integrity | Only the title was linted. | The policy from the base checks whitespace, six evidence fields, three acceptance rows, six confirmations, tracker links, current SHA, changed cases, assertion counts, thresholds, placeholders and mandatory workflow structure. Update PR evidence on each push. |
| Security quality gate | CodeQL targeted master. Vulnerable dependencies and Windows behavior had no mandatory PR gate. | Extended Python and JS/TS scans on main, high severity results in touched files, npm lock audits including development dependencies, and Windows client/worker regressions must finish. The weekly scan checks CodeQL findings across all files. |
| zizmor | Scanner results could be uploaded without blocking. | Medium and high offline findings block PRs and merge groups. Online scans still publish on main and schedule. |

Run `bash scripts/ci/check-api.sh "$base"` after `npm run build-documentation`. The generator validates the specification and the comparison preserves existing routes, methods, parameters, status codes, security declarations and schema shapes. Keep compatible routes during migration. Standalone specs under `core/*/openapi.yml` join when present.

The performance job collects fresh per-process JSON files from the seeded browser run. For contacts, reports and tasks respectively, five warm samples must have medians at or below 1.5, 2 and 5 seconds. Allow 30 seconds for initial replication (two samples, slower value), 45 seconds with tasks (three samples, median) and 1536 MiB peak RSS per Node worker. This is a coarse regression alarm based on hosted browser runs, separate from browser heap or deployment capacity. Recalibrate deliberately with repeatable measurements.

Run `node --test tests/ci/portability.test.js tests/ci/verification.test.js` to exercise successful and defective inputs. For an enforcement drill open a test PR with incomplete evidence. Verify **Review integrity** fails and GitHub prevents merging. Fill the evidence, confirm all checks apply to the current head and close the drill without merging. Inspect runner logs and preserve the original failure when retrying.

An existing advisory is visible even when unchanged. The audit fails on new high or critical advisory paths and malformed or unavailable reports. Triage inherited risks separately. Tests catch common regressions. Review changes to the guard, source/test mapping, check names, exclusions, dependencies and budgets as sensitive changes. Required names alone cannot distinguish a replaced workflow from the intended one. Require independent review. The one-time installation on `4e41472` uses the candidate checker. Subsequent PRs load it from the trusted base.

Review both the latest combined result and the assertions. The wider gate owns production builds, full coverage, desktop, mobile, integration and Kubernetes tests. Reviewers still need evidence for real provider delivery, physical devices, PDF layout and production privacy, infrastructure and recovery controls.

## `.secretlintrc.json` — credential leak detection

Runs via `npm run scan-logs` in both test jobs after tests complete (see `build.yml` and `scripts/ci/scan-logs.sh`).
Uses two rule sets:

### `@secretlint/secretlint-rule-preset-recommend`

The standard secretlint preset. Covers common secret formats (AWS keys, GitHub tokens, etc.) and HTTP Basic Auth credentials in URLs with a proper domain (e.g. `https://user:pass@example.com`).

### `@secretlint/secretlint-rule-pattern` — custom CHT rules

The recommended preset's `basicauth` rule only matches URLs whose host contains a dot (e.g. `example.com`). CHT services connect to `localhost` and bare hostnames like `couchdb`, so the preset would miss URLs such as `http://admin:pass@localhost:5984` or `couchdb://user:pass@couchdb:5984`. The four custom patterns below fill that gap:

| Rule | Why it exists |
|------|--------------|
| **user:pass@host URL** | Catches credential-bearing URLs in any scheme (`http`, `https`, `couchdb`, etc.) including `localhost` and bare hostnames that the preset's basicauth rule ignores. Safe values (`***`, `[REDACTED]`) are excluded via the URL structure (no credentials means no `user:pass@`). |
| **credential in query parameter** | Catches `?password=…`, `?token=…`, `?pass=…`, etc. in logged request URLs. Excludes already-masked values (`***`, `****`, `[REDACTED]`) via a negative lookahead so intentionally-redacted logs don't trigger false positives. |
| **credential in JSON key/value** | Catches JSON objects logged to stdout/stderr that contain sensitive keys (`"password":"…"`, `"secret":"…"`, etc.). Excludes `***` and `[REDACTED]` values via a negative lookahead. |
| **Authorization header** | Catches `Authorization: Basic …` and `Authorization: Token …` lines accidentally written to logs. Excludes `Bearer ***` (three or more stars) which is the CHT convention for masking bearer tokens; a single `*` prefix is not treated as a mask. |
