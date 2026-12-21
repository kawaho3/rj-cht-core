# Feature verification before merge

Review #28 and the [runtime operating guide](production-runtime.md). Record actual counts, changed files, commit SHA, failures, warnings and unverified environments in the PR. Keep #1, #20, #21, #28, #34 and #124 open. Reference the relevant feature ID and its parent.

## Reproduce the gates

Use the Node and npm versions required by the repository. Install with `npm ci`, prepare the build fixtures and set the normal local COUCH_URL. Use the PR's actual base ref in place of origin/main for stacked branches.

```bash
set -euo pipefail
BASE_SHA=$(git rev-parse origin/main)
git diff --check "$BASE_SHA"
npm run check:pr
npm run lint
npm run lint-translations
node scripts/ci/feature-policy.js "$BASE_SHA"
node scripts/ci/review-integrity.js "$BASE_SHA"
node scripts/ci/dependency-audit.js "$BASE_SHA"
npm run test:regressions
npm run build
npm run unit
npm run integration-api
node_modules/.bin/tsc --noEmit -p webapp/tsconfig.app.json
bash tests/prod-foundation/verify.sh
evidence=$(mktemp -d)
git diff "$BASE_SHA" > "$evidence/changes.diff"
UNIT_TEST_ENV=1 node_modules/.bin/mocha --forbid-only --forbid-pending \
  api/tests/mocha/{prod-*,fail-closed-auth-guard,register-prod-routes,verify-pr-evidence,middleware/request-budget}.spec.js \
  --reporter json --reporter-option "output=$evidence/tests.json"
node scripts/ci/verify-pr-evidence.mjs --diff "$evidence/changes.diff" --test-report "$evidence/tests.json"
```

The API coverage floors are 95% statements and lines, 94% functions and 90% branches. Keep full discovery and coverage enabled. A focused suite supplements the repository suites. Use a clean disposable stack for Docker and deployment tests. Check the hosted merge result and reproduce the highest-risk case independently.

## Evidence required for each feature

1. **Persistence.** Apply and rerun the numbered migration on a clean and upgraded database. Check rollback, data isolation, encrypted payloads, replay retention and private vault recovery after interruption.
2. **Domain.** Exercise valid and invalid business states, concurrent writes, conflicting keys, actor and tenant changes, quotas, latency and signed event delivery. Verify one usage unit for one accepted operation. Never expose raw clinical input in logs or telemetry.
3. **API.** Test actual CHT sessions, permitted and denied roles, service credential expiry, spoofed headers, canonical and alias routes, malformed input and rate limits. Verify response bodies and persisted state.
4. **Browser.** Mount the real workspace and dedicated flow. Test navigation, localization, loading and empty states, timeout, reconnect, session change, access revocation and saved data after reload. Prove test discovery in the appropriate Karma or end-to-end suite.
