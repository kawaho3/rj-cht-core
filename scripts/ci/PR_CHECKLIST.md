# Before a feature PR

Follow the [mandatory guide](../../docs/feature-verification.md) and [issue #28](https://github.com/kawaho3/rj-cht-core/issues/28). The author records the evidence and the reviewer repeats the highest-risk path. A blocked acceptance test keeps the PR open.

- [ ] Trace the complete requirement to the existing architecture, permissions and persisted result.
- [ ] Reproduce the failure, verify the fix, test invalid input, concurrency and recovery as applicable.
- [ ] Run required and feature-specific commands on the tested SHA. Review skipped or missing tests, changed assertions, scanner findings and coverage.
- [ ] Update contracts, user documentation and rollback steps. Verify defaults, existing data, compatibility and real-world behavior.
- [ ] Fill in every evidence field and table row in the PR template. Explain inapplicable cases. In the unverified items field, name every outstanding check and its owner. Use exactly `None` only after all required evidence is available.
- [ ] Require the current checks and review. After merging verify main and update only the associated issue or feature checkbox.

Developers and AI agents follow [tracker #1](https://github.com/kawaho3/rj-cht-core/issues/1). Read the feature issue, existing branches, reviews and the first failing log. Use the existing PR for follow-up fixes. Write down the expected saved record, visible output and access rules before changing the code.

## Run from the repository root

Use a clean checkout with Git LFS, Node 22.23.4, npm 10.9.x, ShellCheck, Chrome and `xsltproc`. Use a disposable local database for integration runs. The example URL below is for unit fixtures. Never use production credentials, patient records or paid providers in PR tests.

```bash
set -e
export COUCH_URL=http://admin:pass@localhost:5984/medic-test
export VERSION="$(node -p 'require("./package.json").version')-rj-ci"
npm ci
export PATH="$PWD/node_modules/.bin:$PATH"
./scripts/build/build-prepare.sh
npm run check:pr
base=$(git merge-base HEAD origin/main)
git diff --check "$base"
node scripts/ci/review-integrity.js "$base"
node scripts/ci/feature-policy.js "$base"
node scripts/ci/dependency-audit.js "$base"
npm run lint
npm run lint-translations
npm run test:regressions
```

Stage new tests first so the tracked-file check sees them. Run the affected full suites below and `npm run build` for production assets. Run server suites in separate processes. For a bug, keep the failing case, show it fails on the prior revision, and rerun after the fix. Rerun with the relevant neighboring suite to catch shared mocks or stale state.

## Which failures to reproduce

| Prior PRs | What to verify with synthetic data | Commands after preparation |
| --- | --- | --- |
| [#12](https://github.com/kawaho3/rj-cht-core/pull/12) and [#18](https://github.com/kawaho3/rj-cht-core/pull/18) | Two destinations share a queue. Fail one send, retry, change consent and simulate a write conflict. Save the receipt before removing only the successful destination. Race two webhook saves and confirm the winner retains its vault reference. Reject non-admin setup and keep secrets out of errors. | `npm run unit-shared-lib`, `npm run unit-sentinel`, `npm run unit-api`, `npm run unit-admin` |
| [#13](https://github.com/kawaho3/rj-cht-core/pull/13) and [#15](https://github.com/kawaho3/rj-cht-core/pull/15) | Use clean installation, restart, local edits, linked appointments and cancellations. Test the due-date boundary, overlapping runs, changed consent or phone, and more than one page of records. | `npm run test:regressions`, `npm run unit-shared-lib`, `npm run unit-api`. For the outpatient pack also run `./config/outpatient-followup/test/first-boot.sh` with Docker. |
| [#14](https://github.com/kawaho3/rj-cht-core/pull/14) | Test print with and without permission, offline attachments, hidden fields, signature, last page, and unrelated reports. Restore browser APIs after each test. Inspect a multipage PDF. | `npm run unit-webapp`, then print a synthetic report from the built webapp. |
| [#17](https://github.com/kawaho3/rj-cht-core/pull/17) | Compare two users and an instance-wide role. Include shared contacts, unassigned tasks, duplicate outcomes and midnight. Change the data or session before exporting. Verify the CSV rows and permissions again. | `npm run unit-webapp`, `npm run unit-api` |
| [#16](https://github.com/kawaho3/rj-cht-core/pull/16) | Confirm default manual entry. Try denied access, a hidden tab, late results, discard, line breaks, Hindi digits and precision loss. Compare preview, input and submitted document. | `npm run unit-webapp`, `npm run build-cht-form`, `npm run integration-cht-form` |
| [#19](https://github.com/kawaho3/rj-cht-core/pull/19) | Check redirects and generated form links on mapped ports. Wait for the actual menu and labels. Use seeded records, translated labels, desktop, mobile and minimum Chrome. Check recovery after service restarts. | `npm run test-config-default`, `npm run test-config-covid-19`, `npm run integration-api`, plus the **Build and test** Docker, Kubernetes and browser jobs. |

Only features present in the checkout can run. The regression command checks the PR template, issue links, shared-library runner, authorization, messaging, outbound scheduling and queue handling. It also runs the tests for each installed adapter, webhook controller, recall workflow, outpatient pack, workspace subscription API and form builder. A missing library directory or a directory with no runnable suites must fail. A mix of testable and untestable directories must run every available suite. Full browser suites cover the UI. The built form test uses synthetic speech once the voice directive is present. When moving code, update its test mapping in `check-test-selection.js` or `test-regressions.sh` in the same PR.

## Review and merge

1. **Author** links the issue and the tested commit. Fill in the PR evidence table with exact commands, counts, failures and fixes, deployment steps, rollback and the owner of each manual check. Name any other branches used for combined testing. Do not claim hosted tests passed based on local runs.
2. **Reviewer** repeats the highest-risk case. Inspect permissions at the API and data layer, saved values, logs and exports. Check that new assertions fail on broken code. Check for reduced coverage, hidden skips, changed selectors or arbitrary sleeps.
3. **Maintainer** verifies the latest merge result against `main`, all applicable checks and reviewer feedback. Investigate the first failure before rerunning. After merge, verify the main run and link the commit and any follow-up on the issue.

## GitHub enforcement

The [combined ruleset](../../.github/rulesets/mandatory-quality.json) lists the complete required set. Preserve unrelated requirements. **Review integrity** checks evidence on PR edits and compares the candidate against the base. **Security quality gate** requires scans and dependency checks. **Feature quality gate** includes isolated tests and synthetic installations. The workflow scanner is **zizmor**.

**Build and test** calls **Standalone verification**. The final **PR quality gate** requires success from all eight groups. The Docker integration job runs the API server restart tests on a separate fresh stack to avoid affecting subsequent tests. A failed image build blocks Docker and k3d. Other groups continue and report their own results.

The gate checks the jobs it receives. It cannot prove a test covers the right business rule. Reviewers must still inspect PDF layout, live microphone behavior and real provider delivery where applicable. For example, a successful send followed by a lost receipt can still cause a duplicate on retry. A sandbox check needs a controlled account. The outgoing SMS sandbox, configured Apdex target and published-release upgrades are outside normal PR runs. Visual cases run on their matching viewport.

**Repository admin** — Apply the [combined rules](../../.github/rulesets/mandatory-quality.json) on main after all five checks appear. See the [installation and verification instructions](README.md#enforcement-on-main). Committing a template alone does not activate enforcement.

Confirm that a failed check prevents a merge and that success on the latest commit clears that restriction. An unsuccessful check leaves the PR open for correction. If the workflow has not reached a feature branch, update that branch from `main` after the CI PR lands.
