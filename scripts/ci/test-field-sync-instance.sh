#!/usr/bin/env bash
# Use only a fresh, disposable Compose stack and generated test accounts.
set -euo pipefail
cd "$(dirname "$0")/../.."
project="field-sync-$(openssl rand -hex 10)"
COUCHDB_USER="admin"
COUCHDB_PASSWORD=$(openssl rand -hex 24)
COUCHDB_SECRET=$(openssl rand -hex 24)
RJ_FIELD_SYNC_TENANT_ID="$project"
RJ_FIELD_SYNC_SECRET=$(openssl rand -hex 32)
RJ_FIELD_SYNC_USER=sync-north
RJ_OTHER_USER=sync-south
RJ_FIELD_SYNC_PASSWORD="Test!7$(openssl rand -hex 16)"
RJ_OTHER_PASSWORD="Test!7$(openssl rand -hex 16)"
export COUCHDB_USER COUCHDB_PASSWORD COUCHDB_SECRET RJ_FIELD_SYNC_TENANT_ID RJ_FIELD_SYNC_SECRET
export RJ_FIELD_SYNC_USER RJ_FIELD_SYNC_PASSWORD RJ_OTHER_USER RJ_OTHER_PASSWORD

compose() {
  docker compose --env-file /dev/null -p "$project" -f docker-compose.local.yml "$@"
}

base=http://127.0.0.1:8080
create_worker() {
  local name=$1 password=$2
  curl -fsS --max-time 30 -u "$COUCHDB_USER:$COUCHDB_PASSWORD" -X PUT "$base/medic/$name-district" \
    --json "{\"type\":\"district_hospital\",\"name\":\"$name district\"}" | jq -e '.ok == true' >/dev/null
  curl -fsS --max-time 30 -u "$COUCHDB_USER:$COUCHDB_PASSWORD" "$base/api/v1/users" --json @- <<JSON |
{
  "username":"$name", "password":"$password", "password_change_required":false, "roles":["chw"],
  "place":{"_id":"$name-center","type":"health_center","name":"$name center","parent":"$name-district"},
  "contact":{"_id":"$name-contact","name":"Synthetic $name"}
}
JSON
    jq -e --arg name "$name" '.user.id == ("org.couchdb.user:" + $name)' >/dev/null
}

trap 'compose down --volumes --timeout 5' EXIT
compose up -d --build --wait --wait-timeout 420
curl -fsS --retry 20 --retry-all-errors --retry-delay 2 --max-time 10 "$base/api/v2/monitoring" \
  -H 'Accept: application/json' | jq -e '.version.couchdb' >/dev/null
create_worker "$RJ_FIELD_SYNC_USER" "$RJ_FIELD_SYNC_PASSWORD"
create_worker "$RJ_OTHER_USER" "$RJ_OTHER_PASSWORD"
node scripts/ci/verify-field-sync.js
