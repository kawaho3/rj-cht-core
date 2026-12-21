# Visit payment links

Visit payments are off by default. Each installation can configure one merchant, one eligible form and one fixed fee. A database administrator can retrieve each link and share it through an approved channel. The integration sends no patient contact information and does not send messages.

| `VISIT_PAYMENT_MODE` | Merchant | Link requested |
| --- | --- | --- |
| `sandbox` | Disposable local test merchant | Simulated UPI checkout |
| `test` | Razorpay Test Mode with an `rzp_test_` key | Standard Payment Link (`upi_link: false`) |
| `live` | Razorpay Live Mode with an `rzp_live_` key | UPI Payment Link (`upi_link: true`) |

Razorpay [does not support UPI Payment Links in Test Mode](https://razorpay.com/docs/api/payments/payment-links/create-upi/). Use a [Standard Payment Link](https://razorpay.com/docs/api/payments/payment-links/create-standard/) to verify checkout and webhook delivery with a test account. This check cannot establish live UPI availability. The worker never switches modes automatically.

## Run the isolated demonstration

Use Node.js 22.23.4 and Docker Compose v2 from the repository root. Keep ports 8080, 8443 and 9090 free.

```sh
node scripts/visit-payments/test.js
```

The [feature workflow](../../.github/workflows/feature-quality.yml) runs this command on every PR containing the feature. The script creates a new Compose project with random credentials, a fresh database and a local test merchant. It builds the images, submits synthetic visits, invokes the normal Sentinel scheduling hook, opens a simulated ₹125 checkout and sends signed callbacks. It checks the final CouchDB revision after concurrent webhook deliveries, a replay, an edited visit and a late expiry. It also checks that an unauthenticated user cannot retrieve the link and that a forged signature fails. The script removes its project and volumes on exit.

Use `--override path/to/build.yml` for a trusted build override such as the proxy CA in the [root README](../../README.md). Use `--no-build` only with images already built from this revision. The local merchant emulates a small subset of the Razorpay API. It uses synthetic keys, never contacts Razorpay and cannot transfer money.

## Verify with a Razorpay test account

1. Use a disposable deployment and a dedicated Razorpay test account with Standard Payment Links. Confirm Test Mode in the dashboard. Allow Sentinel HTTPS access to `api.razorpay.com`. The default local Compose network is internal. Provide an HTTPS endpoint for the webhook with the original request bytes intact. Keep CouchDB private.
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

5. Repeat the GET after the next five-minute cycle. Check for `pending`, `amount_paise: 12500`, `currency: "INR"` and a `short_url`. Confirm a single Standard link for ₹125 in the test dashboard. Use Razorpay's simulated checkout on that link. Stop if the checkout asks for a real payment.
6. Confirm the [signed paid event](https://razorpay.com/docs/webhooks/payment-links/) returned HTTP 200 with `{"applied":true}`. Repeat the GET. Expect `paid`, the matching `payment_id`, a `paid_at` timestamp in epoch milliseconds and no `short_url`. Redeliver the original signed event and confirm HTTP 200 with `{"applied":false}` and unchanged payment ID, timestamp and ledger revision.
7. The maintainer should record the tested commit, mode, amount, redelivery result and count of captures in the PR. Exclude credentials, webhook bodies, URLs, account identifiers and patient information. A local sandbox run covers only the isolated simulation.

## Operational behavior

- The rule requires a matching `data_record` with no errors, `reported_date >= from` (Unix milliseconds) and `fields.payment_requested` equal to the string `yes`. Choose a new activation time for each rollout. The fee is a whole number of paise, at least 100. Client-supplied amounts and payment statuses have no effect.
- The order lives in `medic-sentinel`. Its ID derives from the merchant account, mode and visit ID. Repeated changes in that scope cannot reset the order. Only the opaque reference, amount, currency and constant checkout options go to Razorpay. Treat payment URLs as sensitive. Only CouchDB `_admin` users can retrieve payment details.
- The worker claims up to 25 due requests per cycle. Queue creation, claim, link persistence and capture require CouchDB to confirm the same order and a fresh revision. An ambiguous claim never starts provider work. It rechecks consent, form and price before sending. If eligibility changed, it marks the queued order `void`. Requests with uncertain outcomes back off from five minutes to one hour and look up the same reference before retrying. Investigate persistent queue growth or provider errors. A recovered paid link still needs a signed callback.
- The webhook verifies the raw body with HMAC-SHA256 (`X-Razorpay-Signature`), merchant, order, link type, currency and full capture amount. Both `status: "captured"` and `captured: true` are required on the payment. A capture and its payment ID are stored in one revision. An earlier closure can be superseded by a verified payment. A later closure cannot undo payment. A conflicting payment ID returns 409. If storage is unavailable or the link is still being saved, HTTP 503 requests redelivery.
- Live mode requires `VISIT_PAYMENT_MODE=live`, a matching `rzp_live_` key, its own webhook secret and a new activation time. Switching mode or merchant changes the order namespace. Reconcile outstanding links before switching. No refunds, automatic link revocation or automatic delivery to patients are included.

## Disable or roll back

Set `transitions.visit_payment.disable` to `true` to stop new orders and hide pending links. Previously shared URLs may remain active. Cancel those links at Razorpay or wait for settlement while the webhook stays available. After reconciliation, remove the transition entry before deploying an older version, remove the provider webhook, clear the five environment variables and restart the services. Preserve the ledger for reconciliation and retention requirements. No existing visit needs migration.

### Verify the report view

Use an eligible synthetic report with payment_requested set to yes. In Reports,
a database administrator can request the status and amount explicitly. The
screen cancels pending requests when switching reports. Only pending orders
with renewed eligibility and a validated provider link expose checkout.
No payment status or checkout URL is added to the offline report. Refresh after
a network interruption or callback. The sandbox loopback link is for the local
exercise only and is intentionally absent from the production browser view.

With test-mode credentials only, compare the captured amount and order revision
before and after replay and restart. Record counts and mode only. Redact payment
IDs, account details, signatures, callback payloads and short URLs. Keep live
creation disabled until the operator signs off on reconciliation.
