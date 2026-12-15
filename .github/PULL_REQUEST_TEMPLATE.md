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

<!-- Link the feature issue with Closes #N. For shared work use Refs #N. Keep tracker #1 open. -->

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

## Regression evidence

Review [tracker #1](https://github.com/kawaho3/rj-cht-core/issues/1) before opening the PR. Identify the commit tested, affected roles and overlapping PRs. Use synthetic data and remove secrets from logs.

| Acceptance criterion or prior defect | Test or command | Expected result | Actual result and count |
| --- | --- | --- | --- |
| Normal use and saved or exported data | | | |
| Denied, invalid or missing input | | | |
| Retry, interruption or recovery | | | |

<!-- Show the failure before the fix. Explain non-applicable rows. Name the owner and remaining steps for any blocked or manual check. Include migration and rollback instructions where relevant. -->

- [ ] I ran `npm run check:pr`, lint, translation checks, the applicable regression suites and the production build. I recorded any gaps above.
- [ ] I tested the affected permissions, duplicate requests, session changes and offline data where applicable. I restored mocks and kept coverage thresholds intact.
- [ ] I checked related open PRs and tested shared behavior against the current base.

The reviewer should reproduce the highest-risk case. The maintainer should check **PR quality gate** on the latest revision and review any outstanding evidence before merging.

<!-- COMPOSE URLS GO HERE - DO NOT CHANGE -->

# License

The software is provided under AGPL-3.0. Contributions to this project are accepted under the same license.

