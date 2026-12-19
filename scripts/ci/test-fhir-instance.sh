#!/usr/bin/env bash
# Synthetic localhost only. CI builds fresh images. A local run can supply a prebuilt image override.
set -euo pipefail
umask 077
root=$(mktemp -d)
project="fhir-$(openssl rand -hex 8)"
export RJ_FHIR_TENANT_ID=synthetic RJ_FHIR_USER=admin COUCHDB_USER=admin
export RJ_FHIR_KEYS="$root/server" RJ_FHIR_CLIENT="$root/client"
COUCHDB_PASSWORD=$(openssl rand -hex 24)
COUCHDB_SECRET=$(openssl rand -hex 24)
export COUCHDB_PASSWORD COUCHDB_SECRET

files=(-f docker-compose.local.yml -f docker-compose.fhir.yml)
build=--build
if [[ $# == 1 ]]; then
  files+=(-f "$1")
  build=--no-build
fi
compose() {
  docker compose -p "$project" --env-file /dev/null "${files[@]}" "$@"
}
cleanup() {
  compose down --volumes --timeout 5
  if [[ $(id -u) != 1000 ]]; then
    sudo chown -R "$(id -u):$(id -g)" "$RJ_FHIR_KEYS"
  fi
  rm -rf -- "$root"
}

mkdir "$RJ_FHIR_KEYS" "$RJ_FHIR_CLIENT"
trap cleanup EXIT
openssl rand 32 > "$RJ_FHIR_KEYS/audit.key"
# Stand in for a test group's exporter. Never generate production R08 material here.
openssl rand 32 > "$RJ_FHIR_CLIENT/r08-exporter.key"
openssl genpkey -algorithm Ed25519 -out "$RJ_FHIR_CLIENT/r08.key"
openssl pkey -in "$RJ_FHIR_CLIENT/r08.key" -pubout -out "$RJ_FHIR_KEYS/r08.pub"
if [[ $(id -u) != 1000 ]]; then
  sudo chown -R 1000:1000 "$RJ_FHIR_KEYS"
fi
compose up -d "$build" --wait --wait-timeout 420
curl -fsS --retry 20 --retry-all-errors --retry-delay 2 --max-time 10 \
  http://127.0.0.1:8080/api/v2/monitoring -H 'Accept: application/json' | jq -e '.version.couchdb' >/dev/null
compose exec -T nginx cat /etc/nginx/private/cert.pem > "$RJ_FHIR_CLIENT/https-ca.crt"
printf '%s' "$COUCHDB_PASSWORD" | curl -fsS --max-time 10 --cacert "$RJ_FHIR_CLIENT/https-ca.crt" \
  --cookie-jar "$root/session" --data-urlencode "name=$COUCHDB_USER" --data-urlencode 'password@-' \
  https://localhost:8443/_session >/dev/null
RJ_FHIR_COOKIE=$(awk '$6=="AuthSession" {print $6 "=" $7}' "$root/session")
test -n "$RJ_FHIR_COOKIE"
export RJ_FHIR_COOKIE
node scripts/ci/verify-fhir-bridge.js
