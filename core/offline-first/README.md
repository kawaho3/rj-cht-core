# Verified field sync for offline CHWs

This opt-in extension to CHT replication implements the standalone `internal.core.v1` checkpoint API for R39-F01. Only one CHT deployment and its databases may serve a tenant. The server determines the tenant. Users cannot select one in a request.

## Enable for a local test

Follow the [standalone setup](../../README.md#run-locally). Set `RJ_FIELD_SYNC_TENANT_ID` in the private `.env` to a stable identifier of 1–64 ASCII letters, digits, hyphens or underscores. Generate an independent secret with `openssl rand -hex 32` and store the result as `RJ_FIELD_SYNC_SECRET`. Share both settings across API replicas for this deployment. Use different secrets for different deployments.

```sh
docker compose -f docker-compose.local.yml config --quiet
docker compose -f docker-compose.local.yml up -d --build
```

Leave either value blank to keep the extension disabled. Invalid settings also disable it. To roll back, clear both settings and recreate the API container. Clients resume ordinary replication without sending checkpoints. Rotating the secret or changing the tenant invalidates old tickets and receipt lookups. Account for prior receipts in the deployment's retention and backup policy.

Use HTTPS or localhost for Web Crypto. Create two synthetic offline CHW accounts with separate facilities through App Management. Supply their credentials through the environment as `RJ_FIELD_SYNC_USER`, `RJ_FIELD_SYNC_PASSWORD`, `RJ_OTHER_USER` and `RJ_OTHER_PASSWORD`. Run the smoke test with Node.js 22.23.4 from the repository root.

```sh
node scripts/ci/verify-field-sync.js
```

The script is restricted to loopback port 8080. It exercises authenticated control requests and SSE, checks account isolation and compares all 512 receipt reads at concurrency 16 with the original signed result. It fails if p95 reaches 180 ms or throughput falls below 500 reads per second. The Compose test also checks the API container's peak memory against 1.2 GB using Linux cgroup counters. These checks cover repeated reads of one receipt. Evaluate mixed operations, clinical replication and capacity on the target infrastructure separately.

## Reproduce the automated checks

The [feature workflow](../../.github/workflows/feature-quality.yml) runs the device tests alone and after the bootstrapper suite, then exercises subsequent pulls in Chrome. From the repository root with locked dependencies installed, run the following checks. The first-boot test disconnects on the second batch and verifies that PouchDB retains the first 100 revisions and downloads only the last revision on retry.

```sh
./node_modules/.bin/mocha --fail-zero --forbid-only --forbid-pending webapp/tests/mocha/unit/field-sync.spec.js
UNIT_TEST_ENV=1 ./node_modules/.bin/mocha --fail-zero --forbid-only --forbid-pending api/tests/mocha/controllers/field-sync.spec.js
```

For a full local service check, use `bash scripts/ci/test-field-sync-instance.sh` with Docker Compose v2, Node 22, curl, jq and OpenSSL. Keep ports 8080 and 8443 free. The script creates a fresh Compose project, generates two offline accounts in separate facilities, runs the smoke test and removes the project and volumes on exit. It never needs production credentials. Repeated reads of one receipt measure a single access pattern. Shared CI runners cannot establish deployment capacity.

## Pull and resume

1. The existing CHT permissions and purge rules supply the authorized revision list on `GET /api/v1/replication/get-ids`. Eligible users also receive `field_sync.key` and `field_sync.payload`. The key signs a versioned manifest for their account, contact, assigned facilities and roles.
2. First boot and later pulls verify SHA-256 over the ordered JSON array of `[id, rev]` pairs and over the JSON sequence value. Partial downloads and failed writes abort the pull. Before saving progress the device checks that the exact revisions are present in local PouchDB, including conflict leaves. Normal CHT sync retries missing revisions on the next pull. Optional media continues to use its existing separate cache and retry policy.
3. The device stores one non-replicating `_local/rj-field-sync-v1` record in the user's database. It posts only the v1 metadata to the [OpenAPI endpoint](openapi.yml) with the signed `Idempotency-Key`. No document IDs, clinical content, account identifiers or credentials belong in that payload. A pending receipt survives disconnection. After a fresh verified pull the client retries the same authorized key or replaces it with the newer manifest. It never blindly replays work from a former assignment.
4. The server compiles the fixed three-step dependency graph. It compares the caller's existing replication health count and the CouchDB sequence, then commits `completed` or `refresh_required`. The latter means that the next pull should re-evaluate the manifest. Concurrent writes elsewhere in the database can change the sequence. The receipt covers the metadata comparison only. Clinical completeness, upload success and device integrity require separate checks.
5. Read the receipt at its `Location` or append `/events` to stream progress. The server checks the session and current assignment again before each progress poll. The event name is `com.vitatalent.r39.offline_first_chw_field_sync_hardening.v1`. Reconnect using the last one-based event ID. A fully consumed terminal stream returns 204. Repeat the same POST after interruption to restart unfinished work. Reading a receipt does not enqueue a job.

The device follows a 202 response with up to three reads of the same job within the confirmation budget. Only a valid three-step terminal receipt can replace the pending checkpoint. If the server remains busy, the next verified pull can resume confirmation. Local storage failures surface to the caller. An update by another tab wins a revision conflict. For subsequent pulls, the client also rejects unexpected or duplicate deletion IDs and requires a successful acknowledgement for each deletion.

## Operations and privacy

- Each `rj_cht_core_core_f01_state_f01` document is stored in the restricted Sentinel database. CouchDB revision checks serialize the four writes per key. The signed event chain detects changes to the payload or history on read. Keep database access restricted and protect the signing secret. The deployment must manage retention of this pseudonymous metadata.
- The API budgets 250 ms for a control operation, reserving 100 ms of the 350 ms webapp confirmation budget for transport and delivery. Late authorization results cannot start a checkpoint. Timed-out provider work counts against the concurrency limit until it settles. If confirmation is unavailable the verified local pull remains usable. The API returns a correlation ID and a retryable 503 for provider outages. Temporary 429 and 5xx storage responses have up to three jittered retries. Five failures within 30 seconds trip a process-local circuit with a recovery probe after 15 seconds. Unfinished work resumes on resubmission.
- Use existing CHT Express metrics and API warnings to investigate interruptions. Local configuration is the feature flag. No external telemetry service receives these events.
- Use synthetic data for local testing. This change leaves the existing PouchDB and CHT clinical transport in place. Production use with protected health information requires a separately provisioned isolated HIPAA environment, client-side R08 encryption, access controls, retention review and deployment-specific performance and security verification. This checkout does not provision those systems.

## Reconcile native receipts with the shared workspace

Set the deployment tenant ID to the facility used as the workspace scope. Review and merge the entry from `api/config/prod/offline-field-sync.json` into `CHT_PROD_POLICIES` alongside other enabled features. Follow the foundation deployment guide for database backups, keys and session configuration. Run migrations before accepting work. A mismatched scope, a different account, a partial operation or an expired attestation cannot create a verified receipt.

After the native operation is completed, visit `/prod/features/r39-f01` with the same CHT account and enter its 64-character receipt ID. The browser requests the native snapshot, then submits the returned five-minute attestation to `/api/v2/prod/offline-field-sync`. Only the verified reference and audit digest enter the encrypted SQL state. The native store remains authoritative. The checksum is the resource key, so simultaneous submissions cannot create duplicate records. A supervisor can review the result using the current version. The native operation and scope are unchanged by deletion of the review record.

Monitor unverified receipts and projection failures. On rollback remove this policy, restart the service, retain the SQL ledger and keyring for reconciliation and follow the native rollback procedure. Retain only the receipt history allowed by the tenant retention policy. Do not copy proof headers or source data into logs.
