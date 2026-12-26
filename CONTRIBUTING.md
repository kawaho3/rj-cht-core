# Contributing to RJ CHT Core

<!-- verification-standard:start -->
## Mandatory feature verification

Read the [Mandatory Feature Implementation, Testing & Verification Guide](docs/feature-verification.md) and its [permanent issue #28](https://github.com/kawaho3/rj-cht-core/issues/28) before implementation. The same rules apply to AI agents and people.

1. Map every acceptance criterion to a real outcome, a negative case and evidence. Trace permissions, data storage and affected services. Review prior failures and current main.
2. Prove the old behavior fails. Test the fix in isolation, with neighboring tests and through the real entry point. Verify saved data, side effects and rollback. Use the feature-specific matrix for browser, contract, concurrency, security, performance and deployment risks.
3. Run the [pre-PR checklist](scripts/ci/PR_CHECKLIST.md). Preserve existing tests, assertions, thresholds and scanners. Keep secrets and patient records out of fixtures, reports and logs.
4. Fill in the [PR template](.github/PULL_REQUEST_TEMPLATE.md) for the tested head SHA. Record actual results, failures, unresolved evidence and owners. An independent reviewer repeats the highest-risk case. Keep incomplete work open even when automated checks pass.
<!-- verification-standard:end -->

Use the upstream [CHT documentation](https://docs.communityhealthtoolkit.org/contribute/) for general development guidance. This repository targets `main`. Keep master trackers #1 and #20 open. Link shared work with `Refs #N` and use `Closes #N` only for finished standalone issues.

## 4-Layer Production Verification Standard
See `docs/engineering/verification.md` and `docs/engineering/controls.md`. Keep incomplete PRs in Draft and ensure `node scripts/ci/verify-pr-evidence.mjs` exits `0`.
