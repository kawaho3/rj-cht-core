# Client-encrypted vault operations

Install the reviewed `api/config/prod/e2ee-vault.json` policy with the
[shared runtime](production-runtime.md). Serve the UI in a secure context.
Give vault_custodian to authorized writers and vault_supervisor to the separate
retirement owner. Rehearse with synthetic notes and independent key custody.

1. Provision a random 32-byte wrapping key through the organization's approved
   key manager. The UI accepts standard padded Base64. Never use a password,
   issue comment, browser storage or application logs to transport a key.
   The server cannot recover a lost key. Verify a separate restoration procedure.
2. Open `/prod/features/r39-f18`. Enter the key locally and encrypt a note of
   1 through 65,536 UTF-8 bytes. The client generates a fresh AES-256 data key,
   wraps it with AES-KW and encrypts with AES-GCM, a random 12-byte IV, 16-byte
   tag and UTF-8 associated data formed by R39-F18/v1/ followed by the record ID.
   The client submits only the envelope. It clears the fields after submission,
   on navigation, when offline and on a one-minute input timeout.
3. Reload and enter the key again. Decryption requires a fresh authorized GET
   with the same record ID, version and sealed state. A failed open clears input.
   Test denial, an altered tag and a second tenant before enabling.
4. Rotate by opening the old note, entering an independent replacement key,
   sealing a new record and verifying recovery in a fresh browser. Then have the
   supervisor retire the old record using the stored version. The two writes
   are independent. Retain the original until its replacement is verified.
   Retirement blocks the normal open workflow. It cannot recall previously
   downloaded ciphertext or make retained keys unusable.

The API alias is `/api/v2/rj_cht_core/r08-zero-knowledge-e2ee-sensitive-vault-mode`.
The SHA-256 commitment covers the canonical Base64 ciphertext string for wire
compatibility. Only an authenticated client open validates the tag. The wrapping
key fingerprint is visible to authorized readers. Avoid reusing keys across
tenants. Keep the encrypted ledger and private projection under the same
retention controls as the original record. To roll back, stop issuance and
disable the feature policy. Restore the versioned client, snapshots and keys
together, then verify one recovery before resuming writes. Never revert to
a client that stores only a digest.
