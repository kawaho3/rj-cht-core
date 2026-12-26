#!/usr/bin/env bash
set -euo pipefail
REPO="${1:-kawaho3/rj-cht-core}"
gh api --method POST "/repos/${REPO}/rulesets" --input ci/main-rules.json
echo "Applied main branch protection ruleset to ${REPO}"
