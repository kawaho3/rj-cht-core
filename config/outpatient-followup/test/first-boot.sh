#!/usr/bin/env bash
# Only use a new project with disposable credentials and volumes.
set -euo pipefail
cd "$(dirname "$0")/../../.."
project="rj-outpatient-test-$(openssl rand -hex 10)"
COUCHDB_USER="admin"
COUCHDB_PASSWORD=$(openssl rand -hex 24)
COUCHDB_SECRET=$(openssl rand -hex 24)
export COUCHDB_USER COUCHDB_PASSWORD COUCHDB_SECRET

compose() {
  docker compose --env-file /dev/null -p "$project" -f docker-compose.local.yml \
    -f config/outpatient-followup/compose.yml "$@"
}

check_api() {
  curl --fail --silent --show-error --max-time 12 --retry 8 --retry-delay 2 --retry-all-errors \
    -u "$COUCHDB_USER:$COUCHDB_PASSWORD" "http://127.0.0.1:8080/$1" | jq -e "$2" >/dev/null
}

compose config --quiet
trap 'compose down --volumes' EXIT
compose up --build --wait --wait-timeout 420
for service in api sentinel; do
  compose exec -T "$service" node -e 'if (new URL(process.env.COUCH_URL).hostname !== "haproxy") process.exit(1)'
done
verify_install() {
  check_api api/v1/settings '.roles.outpatient_coordinator.offline == true and
    .permissions.can_create_records == ["outpatient_coordinator"]'
  check_api medic/branding '.title == "Outpatient Follow-up"'
  for form in outpatient_appointment outpatient_outcome; do
    check_api "medic/form:$form" ".internalId == \"$form\" and ._attachments.xml != null"
  done
}
verify_install
compose restart api sentinel
compose up --wait --wait-timeout 420
verify_install
