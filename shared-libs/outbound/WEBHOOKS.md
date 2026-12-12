# Named webhooks

A database administrator can send selected fields from one report form to a trusted HTTPS receiver.
A CRM or spreadsheet integration can consume the JSON at that receiver.
Deploy the API, admin assets, Sentinel worker and updated Sentinel design document together.

## Connect a receiver

1. Choose a unique name such as `visits`. Use letters, digits, underscores and hyphens, starting with a letter or underscore.
2. Store the receiver's raw bearer token under `webhook-visits` using the existing credentials API.
   Omit the `Bearer ` prefix. The following Bash example prompts for the token and the administrator password.

   ```bash
   read -rs -p 'Receiver token ' token
   printf '%s' "$token" | curl --fail --user "$CHT_ADMIN" --request PUT \
     --header 'Content-Type: text/plain' --data-binary @- \
     "$CHT_URL/api/v1/credentials/webhook-visits"
   unset token
   ```

   Set `CHT_URL` to the HTTPS origin of the instance and `CHT_ADMIN` to the administrator username.
   Repeat the credential request to rotate the token. The worker reads it from the vault on each attempt.
3. Open **App Management → Webhooks** (`/admin/#/webhooks`). Enter the name, form ID and a trusted
   HTTPS endpoint without credentials, query parameters or fragments. Never put secrets in the URL.
4. Add one mapping per output field. Review the fields before saving. If outbound delivery is disabled,
   enabling it also activates other configured outbound destinations. Check those settings first.

The equivalent authenticated request is `POST /api/v1/webhooks` with an `application/json` body.

```json
{
  "name": "visits",
  "form": "visit",
  "url": "https://receiver.example/reports",
  "mapping": {
    "reference": "doc._id",
    "attended": "doc.fields.attended",
    "total": "doc.fields.group.total"
  },
  "enableOutbound": true
}
```

Creation preserves existing settings and rejects duplicate names. For managed deployments, the saved entry
is `outbound.visits` with `form`, `mapping` and `destination: { "type": "webhook", "url": "https://receiver.example/reports" }`.
Use the standard application settings workflow to change an existing entry. Keep the name stable across token rotations.

## Delivery and retry status

Only matching, non-deleted `data_record` reports without validation errors qualify. Allowed sources are
`doc._id`, `doc.reported_date`, `doc.form` and individual nested values under `doc.fields`. All mappings
are required. Missing values, objects, arrays and expressions fail before sending. The resulting JSON
contains only the selected scalar fields. A receiver must return a 2xx response within ten seconds.
Redirects are rejected.

Use **Reload** or `GET /api/v1/webhooks` to review the following values for each named destination.

| Value | Meaning |
| --- | --- |
| Delivered | Successful pushes in retained Sentinel completion records. Changed mapped values can count as another delivery. |
| Awaiting retry | Records queued for that destination. Fix missing source fields, credentials or receiver errors before the next scheduled attempt. |
| Last delivery | Latest successful push, displayed in local time. The API reports epoch milliseconds or null. |

The scheduler checks the current report again before retrying. An unchanged payload with a saved success
receipt is skipped. A timeout can occur after the receiver has accepted a request. Use a stable mapped
reference and idempotent updates at the receiver to handle that case.

## Local verification

From the repository root with dependencies installed, run the tests below in Bash. Use a dummy local
CouchDB URL. These tests use a loopback receiver, in-memory PouchDB and synthetic reports.

```bash
export UNIT_TEST_ENV=1 COUCH_URL=http://medic:password@localhost:5984/medic
node_modules/.bin/mocha --require ./shared-libs/outbound/test/setup.js shared-libs/outbound/test/webhook.spec.js
node_modules/.bin/mocha api/tests/mocha/controllers/webhooks.spec.js
node_modules/.bin/mocha shared-libs/transitions/test/unit/transitions/mark_for_outbound.js
node_modules/.bin/mocha sentinel/tests/unit/schedule/outbound.spec.js
```

The receiver returns 503 and then 204. Both attempts contain only `reference`, `attended` and `total`,
including the values `false` and `0`. A third identical submission produces no request. The status fixture
verifies the pending count falls from one to zero while the delivery count increases by one.

## Destination approval

The database administrator approves the exact HTTPS URL, form and field mapping when creating a destination. The API stores that approval separately under `outbound-webhook-binding-<name>` in the credential vault. The sender checks it before reading the bearer credential on every delivery. Rotating the token under the existing name does not change the approval.

The general settings API restricts changes to outbound definitions and activation to database administrators. Changing a URL or mapping directly in app settings does not authorize delivery. To change an approved destination, provision a new name and token through the documented setup and retire the previous definition as an administrator. Recreate any pre-release webhooks created without an approval. If concurrent setup returns a conflict, verify the definition and its approval before resuming delivery.
