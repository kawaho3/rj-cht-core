# Reviewing and playing guidance

Enable the module only on an isolated staging tenant using the [shared runtime](production-runtime.md).
Merge the object in `api/config/prod/voice-guidance.json` into the deployment policy.
Keep the author and reviewer roles on separate accounts. If relationship checks
are installed, authorize the feature scope for the relevant workflow first.
Use synthetic content until the clinical, privacy and device reviews are complete.

1. A guidance_author opens `/prod/features/r39-f04`, enters a pseudonymous
   patient reference and plain text of up to 1,024 characters, and confirms
   current consent. Allowed locales are en-US, en-GB, en-IN, es-ES, fr-FR,
   hi-IN, ne-NP, pt-BR and sw-KE. Check for a matching local voice first.
2. A guidance_reviewer listens to the draft and verifies the text, language,
   patient and source before approving it. Never approve an unverified recording.
   Use an isolated device with headphones. No synthesized audio file is stored.
3. An authorized listener explicitly starts playback. Each click reads
   `GET /api/v2/prod/voice-guidance/{resourceId}/playback` with the active
   session. The response is private and non-cacheable. A stale version, missing
   local voice or network failure requires a retry. No cloud voice is selected.
4. The author or reviewer can revoke consent. This stops subsequent playback
   requests. Stop an in-progress clip on the device as well. A server cannot
   recall text already delivered to an authorized browser.
5. Rehearse revocation and denial in another tenant. Inspect event versions via
   `/ledger` or `/stream`. The versioned alias is
   `/api/v2/rj_cht_core/r02-multilingual-voice-health-guidance`. Mutations require
   an idempotency key and updates and deletes require the stored version.

The encrypted SQL envelope, replay and projection follow the shared retention
policy. Avoid logging text, patient references or responses. Stop writes,
remove this policy and restore the previous asset bundle on rollback. Retain
the migration checksum, key versions and encrypted audit trail. Confirm old
clients have refreshed before restoring access. Clinician acceptance, speech
quality, client-managed encryption and model latency require deployment evidence.
