#!/usr/bin/env bash
# Always build a separate, disposable stack. Never use a caller's instance or credentials.
set -euo pipefail
cd "$(dirname "$0")/../../.."
files=(-f docker-compose.local.yml)
build=--build
if [[ -n "${FORM_STUDIO_BUILD_OVERRIDE:-}" ]]; then
  files+=(-f "$FORM_STUDIO_BUILD_OVERRIDE")
fi
if [[ ${1:-} == --no-build ]]; then
  build=--no-build
  shift
fi
if [[ $# != 0 ]]; then
  echo "Usage: bash scripts/form-builder/test/instance.sh [--no-build]" >&2
  exit 1
fi
project="rj-studio-$(openssl rand -hex 10)"
work=$(mktemp -d)
COUCHDB_USER="admin"
COUCHDB_PASSWORD=$(openssl rand -hex 24)
COUCHDB_SECRET=$(openssl rand -hex 24)
export COUCHDB_USER COUCHDB_PASSWORD COUCHDB_SECRET
export CHT_INSTANCE=http://127.0.0.1:8080 CHT_USER="$COUCHDB_USER" CHT_PASSWORD="$COUCHDB_PASSWORD"

compose() {
  docker compose --env-file /dev/null -p "$project" "${files[@]}" "$@"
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
compose up "$build" --wait --wait-timeout 420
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
test "$(curl -sS --max-time 15 -u "$CHT_USER:$CHT_PASSWORD" -o /dev/null -w '%{http_code}' \
  "$CHT_INSTANCE/medic/form:rj_stock_count")" = 404
"${review[@]}" --approve "$token"
read_instance medic/form:rj_stock_count | jq -e '.internalId == "rj_stock_count" and ._attachments.xml != null' >/dev/null
jq -j '.xform' "$work/reviewed.json" > "$work/expected.xml"
read_instance medic/form:rj_stock_count/xml | cmp "$work/expected.xml" -
# Wait for the real CHT form watcher to render both Enketo attachments.
read_instance medic/form:rj_stock_count/form.html > "$work/form.html"
read_instance medic/form:rj_stock_count/model.xml > "$work/model.xml"
grep -q '/data/boxes' "$work/form.html"
grep -q 'rj_stock_count' "$work/model.xml"
echo "Installed XML matches the reviewed export. Enketo generated the form and model."
read_instance api/v1/settings | jq -e --slurpfile before "$work/before.json" --slurpfile bundle "$work/reviewed.json" \
  '. == ($before[0] * $bundle[0].settings)' >/dev/null
if "${review[@]}" --approve "$token"; then
  echo "Existing form was overwritten" >&2
  exit 1
fi
echo "Instance validation, review, installation, settings preservation and duplicate protection passed."

# Exercise the installed rule in the disposable stack. There is no SMS gateway.
compose restart sentinel
node <<'JS'
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { connect } = require('./scripts/form-builder/install');

const exercise = async () => {
  const { request, origin } = connect(process.env);
  assert.equal(origin, 'http://127.0.0.1:8080');
  const from = '+15555550123';
  const submit = async (id, boxes) => {
    const saved = await request('PUT', '/medic/' + id, {
      _id: id, type: 'data_record', form: 'rj_stock_count', content_type: 'xml',
      reported_date: Date.now(), from, fields: { boxes },
    });
    assert.equal(saved.ok, true);
  };
  await submit('studio-at-limit', '5');
  await submit('studio-below-limit', '4');
  // The transition feed processes reports in sequence. Wait for the second report.
  for (let attempt = 0; attempt < 60; attempt++) {
    const report = await request('GET', '/medic/studio-below-limit');
    if (report.tasks?.length) {
      assert.equal(report.tasks.length, 1);
      assert.equal(report.tasks[0].state, 'pending');
      assert.equal(report.tasks[0].messages[0].message, 'Check inventory');
      assert.equal(report.tasks[0].messages[0].to, from);
      const boundary = await request('GET', '/medic/studio-at-limit');
      assert.equal(boundary.tasks?.length || 0, 0);
      console.log('Sentinel queued exactly one local task and respected the threshold.');
      return;
    }
    await delay(1000);
  }
  throw new Error('Sentinel did not queue the expected local task.');
};
exercise().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
JS
