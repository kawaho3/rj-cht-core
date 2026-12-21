#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
export DB_TEST_SECRET
DB_TEST_SECRET=$(openssl rand -hex 24)
export CHT_PROD_DATABASE_URL="postgres://cht:${DB_TEST_SECRET}@127.0.0.1:5455/cht_test"
export CHT_PROD_TEST_COUCH_URL="http://cht:${DB_TEST_SECRET}@127.0.0.1:5984"
export COUCH_URL="$CHT_PROD_TEST_COUCH_URL/medic-test"
stack=(docker compose -p "cht-foundation-$$" -f tests/prod-foundation/compose.yml)
trap '"${stack[@]}" down -v' EXIT
if ! "${stack[@]}" up --build --wait --wait-timeout 100; then
  "${stack[@]}" ps --all
  exit 1
fi
node_modules/.bin/mocha --forbid-pending --forbid-only tests/prod-foundation/live.spec.js
