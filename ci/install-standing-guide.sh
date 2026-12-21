#!/usr/bin/env bash
set -euo pipefail
REPO="${1:-kawaho3/rj-cht-core}"
gh issue create --repo "${REPO}" \
  --title "Standing Engineering & 4-Layer 100% Verification Guide" \
  --body-file ci/standing-guide-issue.md
