# Dedicated zone for encrypted XForm archives

R39-F02 lets an authorized CHT operator archive an XForm submission that the tenant's R08 client has already encrypted. It checks the installed OpenRosa form and revision, streams the sealed file to private storage, and issues a tamper-evident receipt. It leaves ordinary CHT submissions, replication and backups unchanged. It provides no decryption or download endpoint.

The feature is **off by default**. Use synthetic data for local testing. A production deployment requires a dedicated private tenant network, approved client encryption and signing, protected keys, storage, retention and access controls. Enabling this code alone provides no HIPAA compliance guarantee.

## Trust and deployment boundaries

* Use one CHT deployment, CouchDB cluster, key set, private directory and opaque tenant ID per tenant. The service derives the tenant from configuration. Keep CouchDB, Sentinel, the API listener and the archive inaccessible to clients. Only the trusted reverse proxy may set forwarded headers.
* HTTPS uses a CHT session or Basic authentication. The gRPC endpoint also requires a client certificate signed by the tenant CA. The service checks the online role and both `can_configure` and `can_export_all` using normal CHT rules, including the database admin override. It checks again before publication. This is standalone CHT authorization. An external platform identity or policy provider would require its own integration.
* The client must seal application data with R08 OpenMLS **before** transfer. The trusted attestor must sign only envelopes it knows were encrypted under the tenant's policy. This repository defines the verification contract and ships no production attestation service or private signing key. The server checks the signature, MLS framing, byte count and digest. It cannot inspect the encrypted content or independently establish group membership.
* Keep patient identifiers out of tenant IDs, form names, MLS group IDs, authenticated data and filenames. Those fields can be visible outside the encrypted content. Treat metadata, receipt IDs, logs and backups as sensitive. Never put secrets or archives under the checkout or web root.

## Run locally

Start with the [standalone setup](../../README.md) and its local `.env`. Supply absolute paths outside this checkout. The API runs as UID 1000. It must be able to read the server keys and write to the archive parent. It creates a private tenant subdirectory with mode `0700`. Use a filesystem supporting hard links and fsync.

| Server file under `RJ_PHI_KEYS` | Purpose |
| --- | --- |
| `audit.key` | Exactly 32 random binary bytes shared across this tenant's API replicas |
| `r08.pub` | Trusted Ed25519 public key, PEM SPKI |
| `client-ca.crt` | PEM trust anchor for client certificates |
| `server.crt`, `server.key` | gRPC server certificate chain and private key for the configured hostname |

Use the local overlay with a matching client certificate, signing authority and server identity. The API refuses to start with incomplete server configuration.

```sh
export RJ_PHI_TENANT_ID=synthetic
export RJ_PHI_KEYS=/private/zone/server
export RJ_PHI_STORE=/private/zone/archive
docker compose -f docker-compose.local.yml -f docker-compose.phi.yml config --quiet
docker compose -f docker-compose.local.yml -f docker-compose.phi.yml up -d --build
```

Nginx serves HTTPS at `localhost:8443` and passes TCP through on loopback port 50051 for end-to-end mutual TLS. The zone rejects plaintext HTTP. Install Node 22 and run `npm ci` at the repository root. Set `RJ_PHI_CLIENT` to a private directory containing `client.crt`, `client.key`, `grpc-ca.crt` and `https-ca.crt`. Pin the actual local HTTPS certificate from the trusted Nginx container if self-signed. Use a short-lived CHT session from that deployment.

```bash
export RJ_PHI_ORIGIN=https://localhost:8443
export RJ_PHI_GRPC=localhost:50051
export RJ_PHI_CLIENT=/private/zone/client
read -rs -p 'CHT cookie including AuthSession= ' RJ_PHI_COOKIE
export RJ_PHI_COOKIE
node scripts/phi/transfer.js /private/zone/manifest.json /private/zone/sealed.mls
unset RJ_PHI_COOKIE
```

To roll back, stop the two-file Compose stack with `down` and start only `docker-compose.local.yml`. Preserve the archive, CouchDB volumes and keys. When `RJ_PHI_TENANT_ID` is unset the API returns 404 and starts no gRPC listener.

## Client contract 1.0.0

See [OpenAPI](openapi.yml) for HTTPS and [zone.proto](zone.proto) for the bidirectional RPC. The CLI accepts a JSON object with `key` and `payload`. Generate a lowercase UUIDv4 once for `key`. Use the OpenAPI `Manifest` for `payload`. The `form_id` omits the `form:` prefix and `form_rev` is that document's exact CouchDB revision.

Compute `sha256` over the entire serialized RFC 9420 MLS 1.0 PrivateMessage, including its header. The application message must be 64 bytes to 16 MiB with its complete header inside the first 64 KiB. The tenant's trusted R08 client signs the UTF-8 bytes from this expression with Ed25519 and puts the unpadded base64url result in `payload.attestation`.

```js
JSON.stringify([
  'com.vitatalent.r39.dedicated_hipaa_phi_isolated_vpc_zone.v1',
  tenant, username, key, 1, 'R08_OPENMLS_1', form_id, form_rev, bytes, sha256,
])
```

1. POST the payload with the key in `Idempotency-Key`. A 202 response reserves a job. A 200 replay returns the existing committed receipt. Reusing the same key with different signed parameters returns 409.
2. Open `internal.core.v1.DedicatedZone.Transfer` with exactly one CHT credential in metadata, either `cookie` or `authorization`. Send the receipt's `id` as `open_id`. On `accepted`, send ordered 65,536-byte blocks, with the exact remaining bytes in the last block. Wait for each `receiving` acknowledgement. Send `finish_sha256`, then half-close. A committed replay checks the stored bytes and replies without a second upload.
3. Confirm `committed` and a clean end of stream. The CLI checks the receipt version, event, digest, status and byte count. A committed replay must match the control receipt's audit checksum. GET the receipt at the returned `Location` to check signed state. Only the original CHT name and role set within that tenant can look it up. The REST status read verifies history without reading the file.

## Failure handling and operations

The restricted Sentinel database holds `rj_cht_core_core_f02_state_f02` documents. Compare-and-swap writes protect the HMAC-SHA256 chain from `accepted` to `committed`. Intermediate offsets are transient. The API hashes and writes the same block buffer without assembling the batch in memory. It syncs a private temporary file before linking it at the final name without replacement. A retry can reconcile publication followed by a failed database write. Quiesce all writers before cleaning orphaned `.part` files after an abrupt stop.

The per-process transfer limit starts at eight, drops under pressure and recovers up to 32. Control requests and archive storage phases each have a 350 ms deadline. The archive timer pauses while waiting for a client frame, sending a progress update or checking authorization and the XForm revision. A stream allows five seconds idle between frames and a 30-second transfer budget. Database calls retry 429 and 5xx responses up to three times with jitter. Five failures in 30 seconds open a breaker. After 15 seconds a request probes Sentinel before normal traffic resumes.

If storage stalls, the caller receives a retryable error. The service counts the operation against the transfer limit until the outstanding I/O and cleanup finish. It rechecks permission and the XForm revision after syncing and closing the temporary file, before linking it. A link already in progress at timeout may still succeed. That attempt cannot confirm the receipt. Retry with the same key and original bytes so the service can verify the existing file and reconcile it without overwriting it.

On overload or unconfirmed delivery, keep both local files. The CLI makes up to three jittered retries for temporary responses. After exhaustion, wait for recovery and rerun with the same key and sealed bytes. Never resend plaintext or infer success from partial progress. Investigate integrity failures before retrying. Back up the database, encrypted files and audit key together. Changing the audit key invalidates existing lookups and signatures. Plan a migration before rotation.

The OpenTelemetry API emits operation names, timing and success or failure only. Pending span work is capped at 1,000 events. No exporter is installed here. Register an approved private SDK if required. The SDK must keep automatic request and credential capture disabled.

## Synthetic regression checks

Run the focused suite from the repository root with the locked dependencies installed and the standard test fixtures prepared.

```sh
UNIT_TEST_ENV=1 ./node_modules/.bin/mocha --fail-zero --forbid-only --forbid-pending api/tests/mocha/controllers/dedicated-zone.spec.js
```

The [Feature regression checks workflow](../../.github/workflows/feature-quality.yml) creates a disposable stack, independent TLS identities, an ephemeral signing key and a fresh test session. It rejects a one-byte change and checks 100 uploads and their replays against the REST receipts and stored files. It restarts the API and compares the saved receipt and replay with the original before checking all 100 digests. The controller suite also rebuilds a service from a synthetic ledger snapshot, rejects missing and corrupt files and replays the restored file without a new write. It measures fresh upload turnaround for a 74,536-byte fixture. The fixture uses random bytes in an MLS-shaped envelope. These checks cover transport, storage, replay and receipt validation. The deployment owner must separately verify R08 encryption, private infrastructure, retention and recovery.

## Private infrastructure

[private-zone.yml](private-zone.yml) is an AWS CloudFormation network and storage template for one tenant in a region with three available zones. Set `Tenant` to the API tenant ID. It creates three private subnets, a local-only route table, restrictive security groups and encrypted, backed-up EFS with a tenant access point. The filesystem is retained through stack deletion or replacement. Account for retention and deletion of old backups separately.

Provision private client and workload hosts separately. Attach only the corresponding security groups. Use local host mappings and pre-staged images because public routes and VPC DNS are disabled. Serve HTTPS on 443 and mutual TLS on 50051. Run the API and Sentinel against the tenant's private HA CouchDB cluster. The workload group permits inter-node TCP 5984, 4369 and 9100. Protect cluster traffic and database volumes using the deployment's encryption policy. Grant only required workload roles EFS ClientMount and ClientWrite for the access point. Mount via the regional EFS helper using `tls,iam,accesspoint=<AccessPoint>,mounttargetip=<local-AZ-IP>` and use the mount as the archive parent. Validate IAM, private routing, cluster failover and restore before introducing clinical data.

## Verification

Run `npm run unit-api` for HTTPS, mTLS, client, isolation, tampering, burst and outage tests. They use disposable keys, synthetic framing and a simulated database. Validate infrastructure offline with `cfn-lint core/dedicated/private-zone.yml`. For a live drill use a synthetic encrypted fixture with a disposable attestor and a real CHT form revision. Measure fresh submissions separately from receipt replays. Send 40 concurrent transfers, retry deferred jobs and verify every digest, the absence of partial files and the API restart count.

## Reconcile native receipts with the shared workspace

Set the deployment tenant ID to the facility used as the workspace scope. Review and merge the entry from `api/config/prod/dedicated-phi-zone.json` into `CHT_PROD_POLICIES` alongside other enabled features. Follow the foundation deployment guide for database backups, keys and session configuration. Run migrations before accepting work. A mismatched scope, a different account, a partial operation or an expired attestation cannot create a verified receipt.

After the native operation is committed, visit `/prod/features/r39-f02` with the same CHT account and enter its 64-character receipt ID. The browser requests the native snapshot, then submits the returned five-minute attestation to `/api/v2/prod/dedicated-phi-zone`. Only the verified reference and audit digest enter the encrypted SQL state. The native store remains authoritative. The checksum is the resource key, so simultaneous submissions cannot create duplicate records. A supervisor can review the result using the current version. The native operation and scope are unchanged by deletion of the review record.

Monitor unverified receipts and projection failures. On rollback remove this policy, restart the service, retain the SQL ledger and keyring for reconciliation and follow the native rollback procedure. Retain only the receipt history allowed by the tenant retention policy. Do not copy proof headers or source data into logs.
