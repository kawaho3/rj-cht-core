#!/bin/bash
set -euo pipefail
base=$1
[[ $base =~ ^[a-f0-9]{40}$ ]]
previous="$(mktemp -d)"
# Keep the worktree independent of locally generated specs or untracked files.
trap 'git worktree remove --force "$previous"' EXIT
GIT_LFS_SKIP_SMUDGE=1 git worktree add --quiet --detach "$previous" "$base"
ln -s "$PWD/node_modules" "$previous/node_modules"
(
  cd "$previous"
  mkdir -p shared-libs/cht-datasource/docs
  node scripts/build/generate-openapi.js
)
node scripts/ci/api-contract.js "$previous"
