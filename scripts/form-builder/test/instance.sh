#!/usr/bin/env bash
# Always build a separate, disposable stack. Never use a caller's instance or credentials.
set -euo pipefail
cd "$(dirname "$0")/../../.."
project="rj-studio-$(openssl rand -hex 10)"
work=$(mktemp -d)
COUCHDB_USER="admin"
COUCHDB_PASSWORD=$(openssl rand -hex 24)
COUCHDB_SECRET=$(openssl rand -hex 24)
export COUCHDB_USER COUCHDB_PASSWORD COUCHDB_SECRET
export CHT_INSTANCE=http://127.0.0.1:8080 CHT_USER="$COUCHDB_USER" CHT_PASSWORD="$COUCHDB_PASSWORD"

compose() {
  docker compose --env-file /dev/null -p "$project" -f docker-compose.local.yml "$@"
}

cleanup() {
  rm -rf "$work"
  compose down --volumes
}

read_instance() {
  curl -fsS --max-time 15 --retry 8 --retry-delay 2 --retry-all-errors \
    -u "$CHT_USER:$CHT_PASSWORD" "$CHT_INSTANCE/$1"
}

trap cleanup EXIT
compose up --build --wait --wait-timeout 420
read_instance api/v1/settings > "$work/before.json"
node <<'JS' > "$work/reviewed.json"
const { build, approve } = require('./scripts/form-builder/builder');
const draft = [
  'Create a Stock count form.',
  'Record Boxes as a required integer.',
  'If Boxes is less than 5, send "Check inventory" to the reporter.',
].join('\n');
console.log(JSON.stringify(approve({ ...build(draft), reviewed: true })));
JS

review=(node scripts/form-builder install "$work/reviewed.json")
"${review[@]}" > "$work/plan"
token=$(sed -n 's/^  "approval": "\([a-f0-9]*\)"$/\1/p' "$work/plan")
test "${#token}" -eq 64
if "${review[@]}" --approve wrong; then
  echo "Invalid approval was accepted" >&2
  exit 1
fi
read_instance api/v1/settings | jq -e --slurpfile before "$work/before.json" '. == $before[0]' >/dev/null
"${review[@]}" --approve "$token"
read_instance medic/form:rj_stock_count | jq -e '.internalId == "rj_stock_count" and ._attachments.xml != null' >/dev/null
read_instance api/v1/settings | jq -e --slurpfile before "$work/before.json" --slurpfile bundle "$work/reviewed.json" \
  '. == ($before[0] * $bundle[0].settings)' >/dev/null
if "${review[@]}" --approve "$token"; then
  echo "Existing form was overwritten" >&2
  exit 1
fi
echo "Instance validation, review, installation, settings preservation and duplicate protection passed."
