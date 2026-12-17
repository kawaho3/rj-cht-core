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

Require **Feature quality gate** and the wider **PR quality gate** from [#19](https://github.com/kawaho3/rj-cht-core/pull/19) after both appear on GitHub. A maintainer can add the checks under **Settings → Rules → Rulesets** for `main`. The [feature ruleset template](../../.github/rulesets/feature-quality.json) adds the feature check only. Preserve existing requirements and select GitHub Actions as the expected source. Committing a template does not activate repository rules.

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
