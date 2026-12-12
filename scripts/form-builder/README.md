# Form studio

Use Node.js 22.23.4 with the development dependencies from `npm ci` at the repository root. Start the editor with `npm run form-builder`. Open the printed loopback address and keep the terminal running.

## Write and review a form

Write a short English form title, 1–20 questions and one final rule. Use one instruction per line. Do not enter patient details. The downloaded file includes the draft.

```text
Create a Stock count form.
Ask for Visit date as a required date.
Record Boxes as a required integer.
Collect Notes as optional text.
If Boxes is less than 5, send "Check inventory" to the reporter.
```

Use `text`, `integer`, `decimal`, `date` or `yes/no`. Titles and labels are limited to 60 characters. Questions are optional unless marked required. Match a yes/no answer with `is yes` or `is no`. Compare a number with `is at least`, `is at most`, `is greater than`, `is less than` or `is equal to`. The message is plain text up to 160 characters. The recipient is always Sentinel’s `reporting_unit`, which resolves to the sender or reporting contact. Review SMS routing and costs on the target before enabling a rule.

If the browser already has an available on-device LanguageModel, **Suggest wording with AI** can turn a rough request into this format. Check suggested fields, thresholds and messages. The editor makes no cloud model requests and works without a model. Suggestions pass through the same restricted parser. The parser rejects unsupported lines and never accepts raw code or XML.

**Validate and preview** parses the generated XML and checks bindings, answer options, identifiers and the Sentinel settings. The preview illustrates the questions using browser controls. Test actual Enketo behavior in a disposable instance before rollout. Preview answers stay in the browser. Review the XForm and settings, check the review box, then export. An edit invalidates the previous review. The settings in the JSON are a fragment for a general report, never a complete replacement for an instance configuration.

## Review and install on a test instance

Back up your configuration first. The local editor has no installation endpoint. A server administrator runs these commands separately. Set `CHT_INSTANCE` to the origin of a CHT server using the `medic` database. Use HTTPS for remote instances. The example uses the disposable local stack in the repository README.

```sh
export CHT_INSTANCE=http://127.0.0.1:8080
export CHT_USER=admin
read -rs -p "CHT password " CHT_PASSWORD
export CHT_PASSWORD
npm run form-builder -- install ~/Downloads/rj_stock_count.json
```

The first command to the installer performs a dry run. It regenerates the reviewed bundle, checks the administrator session, posts XML to `/api/v1/forms/validate`, checks for collisions and prints the plan. Review the instance, settings revision, questions, recipient, condition and message. If acceptable, paste the printed `approval` value into the next command.

```sh
npm run form-builder -- install ~/Downloads/rj_stock_count.json --approve YOUR_APPROVAL_DIGEST
unset CHT_PASSWORD
```

The digest binds approval to the export, server, administrator and current settings revision. It confirms deliberate review and is not an identity signature or independent second-person approval. The installer refuses to overwrite a form, reuse an alert or activate dormant rules. It adds one `form:rj_…` document and merges the alert and transition flag into the reviewed settings revision. A concurrent settings change causes a conflict. These are two database writes. If the second fails, the installer attempts to remove only its new form revision when the alert is absent. If confirmation is lost, inspect the form and settings before retrying.

Keep the exported XML, properties and settings changes in your maintained configuration project so future configuration uploads preserve them.

## Test

`npm run test-form-builder` exercises generation, validation, local HTTP routes, the actual Sentinel conditional alert transition and the review and rollback paths. With Docker Compose, curl, jq and OpenSSL installed, `bash scripts/form-builder/test/instance.sh` also builds a fresh local stack, validates and installs a synthetic form, compares the full settings, rejects a duplicate and checks that Sentinel queues a local task only below the threshold. The script needs ports 8080 and 8443 free and removes its disposable volumes on exit.
