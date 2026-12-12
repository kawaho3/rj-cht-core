# Outpatient follow-up template

This template provides a clinic-scoped, offline **Outpatient coordinator** role. A coordinator schedules a follow-up from a patient record. The task becomes available one day before the appointment and remains available through seven days after it. Recording **Completed** resolves the appointment task. **Cancelled** withdraws it without recording a completed visit.

## Start on a fresh instance

Set up `.env` as described in the [local setup guide](../../README.md#run-locally). Run the following from the repository root. The project name gives this instance its own database volumes. Free up ports 8080 and 8443 first if another local instance is running.

```bash
docker compose -p rj-outpatient -f docker-compose.local.yml -f config/outpatient-followup/compose.yml up -d --build
curl --retry 30 --retry-all-errors --retry-delay 2 -fsS http://127.0.0.1:8080/api/v2/monitoring
```

The login page at `http://localhost:8080` displays **Outpatient Follow-up**. The API installs the template during the first startup of an empty instance. To customize the deployment title before building, edit `branding.json`. To set a custom logo, put the image in `branding/` and set `resources.logo` in `branding.json` to the filename.

## Try the workflow with synthetic data

With Bash, curl, and jq installed, run the following from the checkout root to create a sample clinic, a coordinator and a patient. The script reads the local administrator credentials from `.env` and prompts for a password for the sample coordinator.

```bash
(
  set -euo pipefail
  source .env
  read -r -s -p 'Sample coordinator password: ' coordinator_password
  printf '\n'

  post() {
    curl --fail-with-body --silent --show-error --user "$COUCHDB_USER:$COUCHDB_PASSWORD" \
      --json "$2" "http://127.0.0.1:8080/api/v1/$1"
  }

  clinic=$(post place '{"type":"clinic","name":"Sample Clinic"}' | jq -er '._id')
  coordinator=$(post person "$(jq -n --arg clinic "$clinic" \
    '{type:"person", name:"Sample Coordinator", parent:$clinic}')" | jq -er '._id')
  post person "$(jq -n --arg clinic "$clinic" \
    '{type:"person", name:"Sample Patient", parent:$clinic}')" | jq -er '._id'
  post users "$(jq -n --arg clinic "$clinic" --arg contact "$coordinator" \
    --arg password "$coordinator_password" \
    '{username:"sample-coordinator", password:$password, place:$clinic,
      contact:$contact, roles:["outpatient_coordinator"]}')"
)
```

1. Sign in as `sample-coordinator`, set a new password when prompted, and open **Sample Patient** in the **People** tab.
2. Use the **+** menu on the patient record to open **Schedule outpatient follow-up**, set the date to today, and submit.
3. Open the **Record follow-up outcome** task. Select **Completed** and submit. The outcome appears in Reports and the task leaves the active list.

To build the configuration archive and run its focused tests against synthetic reports, install npm dependencies from the root lockfile, then run the following.

```bash
CHT_CONFIG_PACK=outpatient-followup ./scripts/build/build-config.sh
UNIT_TEST_ENV=1 COUCH_URL=http://admin:pass@localhost:5984/medic-test ./node_modules/.bin/mocha config/outpatient-followup/test/pack.spec.js
```

Stop the instance with `docker compose -p rj-outpatient -f docker-compose.local.yml -f config/outpatient-followup/compose.yml down`. Add `--volumes` to also delete the sample database and local certificate.

### Check first boot

Run `./config/outpatient-followup/test/first-boot.sh` on a Docker host with ports 8080 and 8443 free. It creates a randomly named, disposable Compose project, builds the checked-in images, verifies the API and Sentinel route through HAProxy, and checks the deployed role, branding and both form attachments before and after a restart. It removes only its own volumes on exit. The focused tests above also exercise the API installer against an empty in-memory database.
