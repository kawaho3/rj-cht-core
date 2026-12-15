# Workspace subscription sandbox

This opt-in API prototype uses existing CHT accounts and a local payment simulator. It scopes only the records created through the workspace API. Existing CHT reports, contacts, replication and user permissions are unchanged. Use synthetic data only. The simulator signs test events locally and makes no paid calls.

## Run the demonstration

From the repository root, use Node.js 22.23.4 and Docker Compose v2 with ports 8080 and 8443 free. The following Bash commands create a separate project with temporary credentials. The script creates four synthetic users and two workspaces. It races two requests for the last seat, delivers a signed event twice in parallel and marks one test user's settings inactive while the login remains valid. Exiting the subshell discards the project's databases and certificate, even on a failed assertion.

```bash
(
  set -e
  export COUCHDB_USER=admin
  export COUCHDB_PASSWORD="$(openssl rand -hex 24)"
  export COUCHDB_SECRET="$(openssl rand -hex 24)"
  export WORKSPACES_ENABLED=true
  export WORKSPACE_WEBHOOK_SECRET="$(openssl rand -hex 32)"
  project="workspace-demo-$(openssl rand -hex 6)"
  compose=(docker compose -p "$project" -f docker-compose.local.yml)
  trap '"${compose[@]}" down --volumes' EXIT
  "${compose[@]}" up -d --build --wait
  node scripts/workspaces/test-subscriptions.js
)
```

For a different local HTTP port, set `WORKSPACE_TEST_URL` to the matching `http://127.0.0.1:<port>` and adjust the Compose port mapping. For builds behind a TLS-inspecting proxy, add the [proxy CA override](../../README.md#builds-behind-a-tls-inspecting-proxy) to the Compose command.

## Access and plans

Send uncompressed JSON with `Content-Type: application/json` for POST and PUT. Authenticate as a CHT user for every request except the signed subscription webhook. All paths below start with `/api/v1/workspaces`.

| Request | Body | Access and effect |
| --- | --- | --- |
| `POST /` | `{"id":"east","owner":"alice"}` | A CouchDB `_admin` provisions a pending workspace for an existing user. |
| `GET /east` | | The owner sees membership and subscription details. |
| `POST /east/members` | `{"username":"bob"}` | The owner adds an existing user while active and within the seat limit. |
| `DELETE /east/members/bob` | | The owner can remove another member even while inactive. |
| `PUT /east/records/note-1` | `{"text":"test note"}` | A member with an active seat creates or replaces the record. |
| `GET /east/records/note-1` | | A member with an active seat reads the record. |
| `POST /subscription-events` | Signed snapshot below | The simulator updates the plan, seats and status. |

The owner takes the first seat. The `solo` plan has one seat and `team` supports 1–25. On downgrade, earlier members keep their seats. Members beyond the limit regain access when seats become available. Only `active` subscriptions permit record access. Even the provisioning administrator needs a seat to use the record endpoints.

Enrollment and access require both an active CouchDB login and matching active CHT user settings. The API checks both again on each workspace request and after a write conflict. If a member leaves, the owner can remove the membership to free the seat even after the account has been disabled.

## Signed snapshots

Each event describes the complete subscription for one workspace. Send a unique event ID, a positive integer version increasing per workspace, a status of `active`, `past_due` or `canceled`, and a valid plan and seat count.

```json
{"id":"evt_1","workspace_id":"east","version":1,"status":"active","plan":"team","seats":2}
```

Set `X-Workspace-Signature` to `t=<seconds>,v1=<digest>`. The digest is the hexadecimal HMAC-SHA256 of the Unix timestamp in seconds, a literal `.` and the exact request body bytes, keyed with `WORKSPACE_WEBHOOK_SECRET`. Use a separate secret of at least 32 bytes. Requests allow up to 8 KiB and five minutes of clock skew in either direction. Re-sign retries using a fresh timestamp while retaining the original event.

A newer version returns `{"applied":true}`. An identical retry or older version returns `{"applied":false}` without changing the subscription. A conflicting snapshot at the current version or a new version reusing the latest ID returns HTTP 409. Only the latest snapshot and event ID are kept.

## Storage and rollback

The API keeps membership, subscription state and up to 100 text records of up to 1,024 bytes each in one document per workspace in the existing admin-only vault. Workspace and record IDs use 1–64 lowercase ASCII letters, digits and hyphens, beginning with a letter or digit. Membership uses case-sensitive usernames. Remove memberships before reusing usernames. Database administrators retain direct access to the vault.

No migration is required. To disable the routes, set `WORKSPACES_ENABLED=false`, clear `WORKSPACE_WEBHOOK_SECRET` and recreate the API container. The routes return HTTP 404. Disabling leaves existing vault documents in place.
