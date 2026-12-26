# FHIR R4 and DHIS2 reporting bridge

R39-F03 synchronizes monthly facility totals. A trusted client imports a DHIS2 dataValueSet, a FHIR R4 collection Bundle or the existing CHT DHIS export. It encrypts changed totals, signs a packet and sends it to CHT. Other sessions of the same operator receive the latest values over WebSocket and can export either format locally.

The bridge is off by default. It leaves ordinary forms, reports and replication unchanged. This version covers aggregate reporting. It rejects patient records, free text, arbitrary FHIR resources and unsupported dimensions. No public endpoint, automated forwarding or external credentials are needed. Files intended for an external DHIS2 or FHIR server must be imported by an authorized operator using that server's normal controls.

## What maps across

Each aggregate cell is identified by dataset, month, facility, data element and optional dimensions. A second value for the same cell in one packet is rejected. A zero is a count and an omitted cell is unchanged. Use an explicit deletion to withdraw a total.

| DHIS2 field | FHIR R4 collection profile |
| --- | --- |
| `dataSet`, `period` | Bundle identifier value `<dataSet>/<YYYYMM>` under `https://github.com/kawaho3/rj-cht-core/fhir/monthly-report` |
| `dataElement` | One coding in a final Observation's `code` |
| `orgUnit` | Observation `subject` with type Location and an identifier |
| `period` | Observation `effectiveDateTime` at month precision |
| `value` | `valueInteger` from 0 through 2147483647 |
| `categoryOptionCombo`, `attributeOptionCombo` | Corresponding `valueCode` extensions |

The [mapper](profile.js) defines the coding systems and deterministic UUIDs. Import accepts a dataset-level or row-level org unit. Export writes the unit on each row and canonical decimal strings. DHIS2 `completeDate` is submission metadata and is omitted on export. The bridge does not mark a dataset complete.

## Security and provisioning

Use one isolated VPC, CHT deployment, Sentinel database, key set and opaque tenant ID per tenant. Keep the API reachable only through a trusted proxy that sets the forwarded protocol. Allow HTTPS and WSS to the approved clients. Keep the databases private and protect backups. The local overlay uses loopback and an internal container network for synthetic testing. Hosting clinical data requires deployment-specific privacy review.

The service requires an online CHT identity with `can_export_dhis` or `can_export_all` under the existing CHT authorization rules. A workspace membership alone grants no bridge access. Use a dedicated deployment with appropriately scoped export operators. The stream address is bound to the configured tenant and CHT username. Use a different replica UUID on each device. No server-side username or tenant selector is accepted.

For the server, supply an absolute directory outside the checkout, readable by the API's UID 1000. It contains only `audit.key` (32 random binary bytes) and `r08.pub` (tenant Ed25519 verification key in PEM SPKI). Keep the audit key stable across replicas and restores. Expose the directory read-only under `/run/secrets/rj-fhir`. Set `RJ_FHIR_TENANT_ID` and `RJ_FHIR_ORIGIN` to an opaque ID and the exact HTTPS origin with no trailing slash. The optional overlay sets the origin to `https://localhost:8443`.

The trusted client directory holds the pinned HTTPS CA or certificate in `https-ca.crt`, the authorized Ed25519 signing key in `r08.key` and the 32-byte R08 MLS exporter output in `r08-exporter.key`. These files stay on the client. Use the RFC 9420 exporter with the event name below as label and UTF-8 `JSON.stringify([tenant, username])` as context. Provision matching material to authorized clients through the tenant's R08 enrollment process. This repository implements the consumer side of that contract. It cannot attest to the origin of keys supplied by an operator. Protect signing and exporter credentials separately from CHT and keep them out of environment variables, Git, logs and backups of the API.

The [client codec](../../scripts/fhir/codec.js) derives separate HMAC index and AES-256-GCM encryption keys. Each cell has a fresh 96-bit random IV and a 128-bit authentication tag. Its associated data binds the tenant, account, stream, cell, writer and clock. The client signs the canonical delta including the tenant, user and idempotency key. The API verifies the signature and keeps opaque values in the restricted Sentinel database. Timing, counts and pseudonymous tags remain visible. Migrate and reseal existing data before retiring exporter material. Revocation and enrollment belong to the deployment's identity and key management systems.

## Local setup and use

Prepare the [standalone environment](../../README.md), Node 22.23.4, npm 10.9.x and the private files described above. Use synthetic data and a disposable CHT instance. Set `RJ_FHIR_KEYS` to the directory containing only the two server files.

```bash
umask 077
export RJ_FHIR_TENANT_ID=synthetic RJ_FHIR_KEYS=/private/server
export RJ_FHIR_CLIENT=/private/client RJ_FHIR_ORIGIN=https://localhost:8443
docker compose -f docker-compose.local.yml -f docker-compose.fhir.yml config --quiet
docker compose -f docker-compose.local.yml -f docker-compose.fhir.yml up -d --build
docker compose -f docker-compose.local.yml -f docker-compose.fhir.yml exec -T nginx \
  cat /etc/nginx/private/cert.pem > "$RJ_FHIR_CLIENT/https-ca.crt"
npm ci
export RJ_FHIR_USER=admin
export RJ_FHIR_REPLICA="$(node -p 'crypto.randomUUID()')"
read -rs -p 'CHT session cookie including AuthSession= ' RJ_FHIR_COOKIE
export RJ_FHIR_COOKIE
```

Keep that replica UUID for this device. Save the following example as `/private/report.json`.

```json
{
  "dataSet": "Set00000001",
  "period": "202604",
  "dataValues": [
    { "orgUnit": "Org00000001", "dataElement": "Ele00000001", "value": "18" }
  ]
}
```

Run the following commands from the repository root. Protect decoded output as sensitive. The first command also works offline with a compatible FHIR Bundle as input. Before uploading a saved packet, the CLI verifies its signature with the current client's key and checks its tenant and account. Use the original signing identity for retries. A malformed source filter or modified packet is rejected locally.

```bash
bridge() { node scripts/fhir/bridge.js "$@"; }
bridge prepare /private/report.json > /private/pending.json
bridge push - < /private/pending.json
bridge snapshot Set00000001 202604 > /private/last.json
bridge read Set00000001 202604 fhir > /private/observations.json
bridge read Set00000001 202604 dhis2 > /private/aggregate.json
bridge watch Set00000001 202604 fhir
```

Use `-` with redirected standard input for `push` and `source`. Both commands limit input to 192 KiB. For the next change, run `bridge prepare /private/report.json /private/last.json` and save the new packet. `bridge delete` accepts the same inputs and targets only the supplied cells.

Run `bridge source - /private/last.json < /private/filter.json` to prepare a packet from the CHT DHIS2 export. Omit the snapshot on first use. The filter is `{"version":1,"dataSet":"Set00000001","period":"202604","orgUnit":"Org00000001"}`. Configure CHT's DHIS dataset, target mappings and contact org units before using this option. This endpoint reads authorized aggregates over TLS for client sealing. Sentinel must have processed pending changes and the underlying data must remain stable during the export.

## Transport, conflict handling and recovery

[OpenAPI 1.0.0](openapi.yml) describes the REST API and binary WebSocket frames under `/api/v2/rj_cht_core/fhir-r4-dhis2-interoperability-bridge`. The event is `com.vitatalent.r39.fhir_r4_dhis2_interoperability_bridge.v1`.

* POST a signed packet with `Idempotency-Key` equal to `<replica UUID>:<new counter>`. The server returns a committed receipt. Retransmit the **same saved bytes** on uncertain delivery. Re-encrypting creates a different request. The latest 65 receipts per stream are replayable. An older counter stays blocked after eviction. On 409, fetch the current snapshot and reconcile before preparing a new change.
* GET `/{id}` for the complete snapshot. Append `?since=<cursor>` to fetch only winning cells changed since a prior cursor. Subscribe to `/{id}/events?since=<cursor>` over WSS for the same snapshot or delta followed by changes. Each binary frame contains a UTF-8 JSON object. A cursor of zero requests everything. Restore only a verified matching base. The stream rechecks authorization on updates and closes on revocation or provider failure.
* Each writer advances its own vector counter by one. Unseen dependencies and backwards clocks are rejected. Among concurrent updates to a cell, larger vector sums win, with lexical replica UUID order breaking ties. The state checksum is independent of arrival order. An HMAC chain records the actual commit order. Atomic CouchDB revision checks protect competing writers. Tombstones prevent old edits from restoring deleted values. Each dataset and month supports 32 writers and 256 distinct cells including tombstones.
* A stalled control operation times out after 350 ms. On a retryable 503, retain the encrypted packet and last verified snapshot. The client retries temporary HTTP responses up to three times with jitter. Five database failures in 30 seconds open a breaker with a Sentinel probe after 15 seconds. The CLI exits unsuccessfully if delivery cannot be confirmed. Reuse the same packet after recovery. Check identity, role and key provisioning on 401 or 403. Investigate integrity failures before continuing.
* The bridge queues at most 1,000 OpenTelemetry span callbacks. Only operation, timing and status are recorded. Use an approved private SDK if an exporter is required.

## Verification and rollback

For a disposable Linux rehearsal, run `bash scripts/ci/test-fhir-instance.sh` after `npm ci` with local ports 8080 and 8443 free. It creates synthetic keys and a fresh Compose project, runs the load test and removes its own volumes. The fixture uses random bytes for the test exporter. The script accepts an optional Compose override file naming already built local images to reuse instead of building them again.

Run `npm run test:regressions` after preparing the default fixtures. The bridge suite includes real loopback TLS, simultaneous sessions, changed permissions, outages and conflict ordering. Run `node scripts/ci/verify-fhir-bridge.js` with the synthetic environment above for the live 50-session test. It writes one random synthetic dataset and checks 2,000 deliveries, reconnects and both export formats. Clear `RJ_FHIR_COOKIE` afterwards.

To disable the feature, bring down the overlay without deleting volumes and restart the base Compose file alone. Unset `RJ_FHIR_TENANT_ID` on other deployments. The routes then return 404 and no upgrade handler is installed. No existing CHT documents require migration. Retain the encrypted state, database backups and key material under the tenant's retention policy.

## Reconcile native receipts with the shared workspace

Set the deployment tenant ID to the facility used as the workspace scope. Review and merge the entry from `api/config/prod/fhir-dhis2-bridge.json` into `CHT_PROD_POLICIES` alongside other enabled features. Follow the foundation deployment guide for database backups, keys and session configuration. Run migrations before accepting work. A mismatched scope, a different account, a partial operation or an expired attestation cannot create a verified receipt.

After the native operation is committed, visit `/prod/features/r39-f03` with the same CHT account and enter its 64-character receipt ID. The browser requests the native snapshot, then submits the returned five-minute attestation to `/api/v2/prod/fhir-dhis2-bridge`. Only the verified reference and audit digest enter the encrypted SQL state. The native store remains authoritative. The checksum is the resource key, so simultaneous submissions cannot create duplicate records. A supervisor can review the result using the current version. The native operation and scope are unchanged by deletion of the review record.

Monitor unverified receipts and projection failures. On rollback remove this policy, restart the service, retain the SQL ledger and keyring for reconciliation and follow the native rollback procedure. Retain only the receipt history allowed by the tenant retention policy. Do not copy proof headers or source data into logs.

The source export also requires an active account with explicit facility assignments. Every contact mapped to the selected organisation unit and dataset must be among those assignments. An unknown unit, mismatched dataset or shared unit covering another facility returns 403. Review mappings and membership before moving a facility.
