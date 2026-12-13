#!/bin/bash
# Run each file separately. A pending or empty suite must not hide behind other passing tests.
set -euo pipefail
export UNIT_TEST_ENV=1

run_suite() {
  echo "Checking $1"
  ./node_modules/.bin/mocha --fail-zero --forbid-only --forbid-pending "$@"
}

run_suite api/tests/mocha/middleware/authorization.spec.js
run_suite api/tests/mocha/services/messaging.spec.js
run_suite sentinel/tests/unit/schedule/index.spec.js
run_suite sentinel/tests/unit/schedule/outbound.spec.js
run_suite shared-libs/transitions/test/unit/transitions/mark_for_outbound.js

# Feature PRs land independently. Select by implementation so deleting a test is a failure.
for adapter in webhook whatsapp-cloud; do
  if [[ -f "shared-libs/outbound/src/$adapter.js" ]]; then
    run_suite "shared-libs/outbound/test/$adapter.spec.js" --require ./shared-libs/outbound/test/setup.js
  fi
done
if [[ -f api/src/controllers/webhooks.js ]]; then
  run_suite api/tests/mocha/controllers/webhooks.spec.js
fi
if [[ -f shared-libs/transitions/src/lib/followup-recall.js ]]; then
  run_suite shared-libs/transitions/test/unit/lib/followup-recall.spec.js
fi

if [[ -d config/outpatient-followup ]]; then
  # The pack builder writes to the same archive as the default fixtures. Restore it even on failure.
  archive=api/build/default-docs
  backup=$(mktemp -d api/build/.regression-pack.XXXXXX)
  mv "$archive" "$backup/original"
  restore_archive() {
    rm -rf -- "$archive"
    mv "$backup/original" "$archive"
    rmdir "$backup"
  }
  trap restore_archive EXIT
  CHT_CONFIG_PACK=outpatient-followup ./scripts/build/build-config.sh
  run_suite config/outpatient-followup/test/pack.spec.js
fi
