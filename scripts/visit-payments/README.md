# UPI links for visits

Visit payments are off by default. Each installation can configure one merchant, one eligible form and one fixed fee. Sentinel requests a Razorpay UPI link for each eligible visit. A database administrator can retrieve the link and share it through an approved channel. The integration sends no patient contact information and does not send messages.

## Run the isolated demonstration

Use Node.js 22.23.4 and Docker Compose v2 from the repository root. Keep ports 8080, 8443 and 9090 free.

```sh
node scripts/visit-payments/test.js
```

The script creates a new Compose project with random credentials, a fresh database and a local test merchant. It builds the images, submits synthetic visits, invokes the normal Sentinel scheduling hook, opens a simulated ₹125 checkout and sends signed callbacks. It checks the final CouchDB revision after concurrent webhook deliveries, a replay, an edited visit and a late expiry. It also checks that an unauthenticated user cannot retrieve the link and that a forged signature fails. The script removes its project and volumes on exit.

Use `--override path/to/build.yml` for a trusted build override such as the proxy CA in the [root README](../../README.md). Use `--no-build` only with images already built from this revision. The local merchant emulates a small subset of the Razorpay API. It uses synthetic keys, never contacts Razorpay and cannot transfer money.

## Verify with a Razorpay test account

1. Use an isolated test deployment with UPI Payment Links enabled on its Razorpay test account. Allow Sentinel HTTPS access to `api.razorpay.com`. The default local Compose network is internal. Provide an HTTPS endpoint for the webhook with the original request bytes intact. Keep CouchDB private.
2. Configure both API and Sentinel with `VISIT_PAYMENT_MODE=test` and `VISIT_PAYMENT_ACCOUNT_ID` matching the webhook's `account_id` (including `acc_`). Set `RAZORPAY_KEY_ID` (`rzp_test_…`) and `RAZORPAY_KEY_SECRET` only on Sentinel. Set an independent random `RAZORPAY_WEBHOOK_SECRET` of at least 32 bytes only on the API and in the test webhook settings. Keep credentials in your secret store. Redeploy the services and the Sentinel design document together.
3. Subscribe to `payment_link.paid`, `payment_link.cancelled` and `payment_link.expired` at `POST /api/v1/visit-payments/webhook`. Verify that invalid signatures return 401. Use a dedicated merchant account or route only these visits' events to this endpoint.
4. Merge the rule into the existing settings, then submit a synthetic report with explicit consent. Run the following on a disposable test instance. Replace the hostname and admin username as needed. Curl prompts for the password.

```bash
base=https://test.example.org
start=$(node -p 'Date.now()')
visit="synthetic-visit-$start"
curl -fsS --user admin --request PUT "$base/api/v1/settings" --json @- <<JSON
{"transitions":{"visit_payment":{"disable":false,"form":"test_visit","from":$start,"amount_paise":12500}}}
JSON
# Wait for Sentinel to log Loading transition "visit_payment".
curl -fsS --user admin --request PUT "$base/medic/$visit" --json @- <<JSON
{"_id":"$visit","type":"data_record","content_type":"xml","form":"test_visit",
 "reported_date":$start,"fields":{"payment_requested":"yes"}}
JSON
curl -fsS --user admin "$base/api/v1/visit-payments/$visit"
```

5. Repeat the GET after the next five-minute cycle. Open the returned `short_url` on a supported test device and complete the provider's test checkout. Verify that the GET changes from `pending` to `paid` with one matching `payment_id` and `paid_at` in epoch milliseconds. Redeliver the original signed event and confirm HTTP 200 with `{"applied":false}` and unchanged payment details. Verify the provider's test dashboard independently before enabling live mode.

## Operational behavior

- The rule requires a matching `data_record` with no errors, `reported_date >= from` (Unix milliseconds) and `fields.payment_requested` equal to the string `yes`. Choose a new activation time for each rollout. The fee is a whole number of paise, at least 100. Client-supplied amounts and payment statuses have no effect.
- The order lives in `medic-sentinel`. Its ID derives from the merchant account, mode and visit ID. Repeated changes in that scope cannot reset the order. Only the opaque reference, amount, currency and constant checkout options go to Razorpay. Treat payment URLs as sensitive. Only CouchDB `_admin` users can retrieve payment details.
- The worker claims up to 25 due requests per cycle. It rechecks consent, form and price before sending. If eligibility changed, it marks the queued order `void`. Requests with uncertain outcomes back off from five minutes to one hour and look up the same reference before retrying. Investigate persistent queue growth or provider errors. A recovered paid link still needs a signed callback.
- The webhook verifies the raw body with HMAC-SHA256 (`X-Razorpay-Signature`), merchant, order, link, currency and full capture amount. A capture and its payment ID are stored in one revision. An earlier closure can be superseded by a verified payment. A later closure cannot undo payment. A conflicting payment ID returns 409. If storage is unavailable or the link is still being saved, HTTP 503 requests redelivery.
- Live mode requires `VISIT_PAYMENT_MODE=live`, a matching `rzp_live_` key, its own webhook secret and a new activation time. Switching mode or merchant changes the order namespace. Reconcile outstanding links before switching. No refunds, automatic link revocation or automatic delivery to patients are included.

## Disable or roll back

Set `transitions.visit_payment.disable` to `true` to stop new orders and hide pending links. Previously shared URLs may remain active. Cancel those links at Razorpay or wait for settlement while the webhook stays available. After reconciliation, remove the transition entry before deploying an older version, remove the provider webhook, clear the five environment variables and restart the services. Preserve the ledger for reconciliation and retention requirements. No existing visit needs migration.
