<!--
Please use semantic PR titles that respect this format:

<type>(#<issue number>): <subject>

Quick example:

feat(#1234): add hat wobble
^--^(#^--^): ^------------^
|     |      |
|     |      + - > subject
|     |
|     + -------- > issue number
|
+ -------------- > type: build|feat|fix|perf|refactor|test|chore

https://docs.communityhealthtoolkit.org/contribute/code/workflow/#commit-message-format
-->

# Description

<!-- DESCRIPTION -->

<!-- Use Closes #N for a completed standalone issue or Refs #N for shared work. Keep #1, #20 and #28 open. -->

<!-- ISSUE NUMBER -->

# Code review checklist
<!-- Remove or comment out any items that do not apply to this PR; in the remaining boxes, replace the [ ] with [x]. -->
- [ ] UI/UX backwards compatible: Test it works for the new design (enabled by default). And test it works in the old design, enable `can_view_old_navigation` permission to see the old design. Test it has appropriate design for RTL languages.
- [ ] Readable: Concise, well named, follows the [style guide](https://docs.communityhealthtoolkit.org/contribute/code/style-guide/)
- [ ] Documented: Configuration and user documentation on [cht-docs](https://github.com/medic/cht-docs/)
- [ ] Tested: Unit and/or e2e where appropriate
- [ ] Internationalised: All user facing text
- [ ] Backwards compatible: Works with existing data and configuration or includes a migration. Any breaking changes documented in the release notes.
- [ ] AI disclosure: Please disclose use of AI per [the guidelines](https://docs.communityhealthtoolkit.org/community/contributing/ai-guidelines/).

## Summary

<!-- Describe the tested scenario, the expected behavior and any remaining blockers. -->

## Commands & Results

Follow the [mandatory guide](https://github.com/kawaho3/rj-cht-core/issues/28). Replace every blank below. Use the full 40-character head SHA. Include one or more exact commands, counts, and a failure observed before the fix. A blocked requirement means the PR stays open.

Tested commit:
Verification command:
Observed result:

## Negative-Case / Before-Fix Proof

Failure reproduced:
Rollout and rollback:
Unverified items:

<!-- Use exactly None only when all requirements are verified. Otherwise name the outstanding checks and owners. -->

<!-- Give a reason for each inapplicable case, identify the owner of outstanding work and use only redacted results. -->

## Acceptance Evidence

| Acceptance criterion or prior defect | Test or command | Expected result | Actual result and count |
| --- | --- | --- | --- |
| Normal use and saved or exported data | | | |
| Denied, invalid or missing input | | | |
| Retry, interruption or recovery | | | |

<!-- Show the failure before the fix. Explain non-applicable rows. Name the owner and remaining steps for any blocked or manual check. Include migration and rollback instructions where relevant. -->

## Mandatory Checklist

<!-- Include persistence and migration, domain validation, authenticated routes and mounted UI evidence as applicable. -->

- [ ] I ran `npm run check:pr`, lint, translation checks, the applicable regression suites and the production build. I recorded any gaps above.
- [ ] I tested the affected permissions, duplicate requests, session changes and offline data where applicable. I restored mocks and kept coverage thresholds intact.
- [ ] I checked related open PRs and tested shared behavior against the current base.

- [ ] I verified the persisted result and reviewed the failure evidence.
- [ ] I checked the contracts, compatibility, security and resource budgets that apply.
- [ ] I documented rollback and identified owners for outstanding checks.

The reviewer repeats the highest-risk case. The maintainer checks the latest merge result, all required jobs and the evidence for each acceptance criterion.

<!-- COMPOSE URLS GO HERE - DO NOT CHANGE -->

# License

The software is provided under AGPL-3.0. Contributions to this project are accepted under the same license.

