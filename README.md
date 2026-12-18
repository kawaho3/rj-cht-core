# RJ CHT Core

![GitHub license](https://img.shields.io/github/license/kawaho3/rj-cht-core)
![Build Status](https://github.com/kawaho3/rj-cht-core/actions/workflows/build.yml/badge.svg)
[![DPG Badge](https://img.shields.io/badge/Verified-DPG-3333AB?logo=data:image/svg%2bxml;base64,PHN2ZyB3aWR0aD0iMzEiIGhlaWdodD0iMzMiIHZpZXdCb3g9IjAgMCAzMSAzMyIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KPHBhdGggZD0iTTE0LjIwMDggMjEuMzY3OEwxMC4xNzM2IDE4LjAxMjRMMTEuNTIxOSAxNi40MDAzTDEzLjk5MjggMTguNDU5TDE5LjYyNjkgMTIuMjExMUwyMS4xOTA5IDEzLjYxNkwxNC4yMDA4IDIxLjM2NzhaTTI0LjYyNDEgOS4zNTEyN0wyNC44MDcxIDMuMDcyOTdMMTguODgxIDUuMTg2NjJMMTUuMzMxNCAtMi4zMzA4MmUtMDVMMTEuNzgyMSA1LjE4NjYyTDUuODU2MDEgMy4wNzI5N0w2LjAzOTA2IDkuMzUxMjdMMCAxMS4xMTc3TDMuODQ1MjEgMTYuMDg5NUwwIDIxLjA2MTJMNi4wMzkwNiAyMi44Mjc3TDUuODU2MDEgMjkuMTA2TDExLjc4MjEgMjYuOTkyM0wxNS4zMzE0IDMyLjE3OUwxOC44ODEgMjYuOTkyM0wyNC44MDcxIDI5LjEwNkwyNC42MjQxIDIyLjgyNzdMMzAuNjYzMSAyMS4wNjEyTDI2LjgxNzYgMTYuMDg5NUwzMC42NjMxIDExLjExNzdMMjQuNjI0MSA5LjM1MTI3WiIgZmlsbD0id2hpdGUiLz4KPC9zdmc+Cg==)](https://www.digitalpublicgoods.net/r/community-health-toolkit)
[![Discourse](https://img.shields.io/badge/discourse-join-blue)](https://forum.communityhealthtoolkit.org/)

RJ CHT Core is a standalone distribution of the Core Framework of the [Community Health Toolkit (CHT)](https://communityhealthtoolkit.org), stewarded by [Medic](https://medic.org/).

For the latest changes and release announcements see the [release notes](./release-notes). The CHT version support matrix (including older app versions) can be found [in the CHT docs](https://docs.communityhealthtoolkit.org/releases/#supported-versions).

## Design a form

Run `npm run form-builder` after `npm ci` to open [Form studio](scripts/form-builder/README.md). Draft a report and a Sentinel alert, preview them locally and export a reviewed configuration for a separate administrator installation.

## Overview

The CHT's Core Framework is a software architecture that makes it faster to build full-featured, scalable digital health apps that equip health workers to provide better care in their communities. To learn more about building an application with the Core Framework, visit the guide for [building community health apps](https://docs.communityhealthtoolkit.org/building/).

The Core Framework addresses complexities like health system roles and reporting hierarchies, and its features are flexible enough to support a range of health programs and local care provider workflows.

Mobile and web applications built with the Core Framework support a team-based approach to healthcare delivery and management. Health workers can use SMS messages or mobile applications to submit health data that can then be viewed and exported using a web application. These web applications are fully responsive with a mobile-first design, and support localization using any written language, including Left-to-Right and Right-to-Left writing systems. They can be installed locally or in the cloud with [Docker or Kubernetes](https://docs.communityhealthtoolkit.org/hosting/cht/).

For more information about CHT's architecture and how the pieces fit together, see [Architecture Overview](https://docs.communityhealthtoolkit.org/technical-overview/architecture/).
For more information about the format of docs in the database, see [Database Schema](https://docs.communityhealthtoolkit.org/technical-overview/data/db-schema/).
For more information about the SMS exchange protocol between webapp and gateway, see [Message States](https://docs.communityhealthtoolkit.org/apps/guides/messaging/sms-states/).

## Continuous integration

Start with [the feature checklist on tracker #1](https://github.com/kawaho3/rj-cht-core/issues/1) and the [local test commands and merge instructions](scripts/ci/PR_CHECKLIST.md).

**Build and test** runs for PRs to `main`, pushes to `main`, merge groups and manual runs. Open **Actions → Build and test → Summary** for the **PR quality gate**. Each required group must succeed. The summary explains failures, cancellations and blocked jobs.

- **Standalone verification** runs inside this workflow. It checks dependencies, Compose, lint, test selection, feature regressions, server and browser units, infrastructure services and API integration. A failed suite stays red while independent suites continue.
- **Build and test** builds production assets and seven Docker images. Only the Docker and Kubernetes integration, WebdriverIO, visual and performance jobs need the image archive. Configuration tests, form integration, docs and translations can run independently. A failed image build blocks the dependent groups. Rerun all jobs if the two-day image archive has expired.
- PRs use local images and read-only permissions. Release publishing and upgrades from published builds require an upstream release environment. Outgoing Africa’s Talking tests require a sandbox key. Apdex needs an explicitly configured instance. These checks are outside PR coverage. Visual tests select cases by screen size and save screenshots for inspection.

## Run locally

This snapshot is based on [CHT Core master at `4f27511`](https://github.com/medic/cht-core/commit/4f275112a5bb045194646ecc6dc9b2748ba26d1e). The [vendor manifest](vendor/MANIFEST.md) records the OpenRosa source and license.

Use Docker with Compose v2 to build all seven services from the checkout. The API and Sentinel images use Node.js 22.23.4. For host-side development use Node.js 22.23.4 or newer within the Node 22 release line and npm 10.9 or newer.

```sh
git clone https://github.com/kawaho3/rj-cht-core.git
cd rj-cht-core
cp .env.example .env
```

In `.env`, set `COUCHDB_PASSWORD` and `COUCHDB_SECRET` to separate values generated with `openssl rand -hex 24`. The password must be URL-safe because it is used in `COUCH_URL`.

The optional [workspace subscription sandbox](scripts/workspaces/README.md) demonstrates isolated records, seat limits and signed billing events on a disposable local stack. It is disabled by default.

```sh
docker compose -f docker-compose.local.yml config --quiet
docker compose -f docker-compose.local.yml up -d --build
curl --retry 20 --retry-all-errors --retry-delay 2 -fsS http://127.0.0.1:8080/api/v2/monitoring
```

Open [the local application](http://localhost:8080) and sign in with the CouchDB credentials from `.env`. HTTPS is available on port 8443 using a locally generated certificate. CouchDB uses Nouveau at `nouveau:5987`. The application and databases share a private internal network. SMS gateways, outbound webhooks, and OIDC require explicit configuration and network access.

Visit payments are off by default. See [UPI links for eligible visits](scripts/visit-payments/README.md) to run an isolated test merchant or configure a Razorpay test account.

The standalone stack uses `CERTIFICATE_MODE=SELF_SIGNED`. The upstream `scripts/docker-helper/cht-docker-compose.sh` and `scripts/add-local-ip-certs-to-docker.sh` are for upstream deployment workflows. The standalone stack builds its images and generates its certificate locally.

### Recall overdue follow-ups

Sentinel can queue reminders for missed appointments through the instance's configured outgoing SMS service. Enable the workflow in app settings after configuring a gateway and collecting consent.

```json
{
  "followup_recall": {
    "enabled": true,
    "appointment_form": "outpatient_appointment",
    "outcome_form": "outpatient_outcome",
    "overdue_after_days": 0,
    "interval_days": 2,
    "max_reminders": 3,
    "message": "Please contact your clinic to arrange a follow-up visit."
  }
}
```

The appointment report supplies `fields.patient_uuid` and a calendar date in `fields.appointment_date` using `YYYY-MM-DD`. The outcome report supplies the same patient UUID and the appointment report's document ID in `fields.appointment_id`. Set `fields.outcome` to `completed` or `cancelled` and submit the outcome at or after the appointment report was recorded. Pending or predated outcomes do not close an appointment. Deploy the updated `medic/followup_recall` view with the API and Sentinel. Record consent on the patient document as the boolean `followup_recall_opt_in: true` and clear it when the patient opts out.

The first reminder becomes eligible the day after the appointment in UTC, plus `overdue_after_days`. Sentinel queues one reminder per appointment in the current cadence interval during the existing outbound send window. It skips elapsed intervals. The outgoing queue rechecks consent, the single normalized SMS recipient and whether the appointment is still open before handing a reminder to the gateway. Gateways control delivery once a message has been handed off.

Use `translation_key` in place of `message` to use a deployment's translated reminder text. Set `enabled` to `false` to pause the workflow.

### Builds behind a TLS-inspecting proxy

If the builder needs a proxy CA, provide its trusted CA bundle as the optional BuildKit secret `proxy_ca`. Keep the following Compose override outside the checkout and add it with a second `-f` flag. Set `RJ_BUILD_CA` to the path of your trusted CA bundle before starting the build.

```yaml
services:
  api:
    build:
      secrets: [proxy_ca]
  sentinel:
    build:
      secrets: [proxy_ca]
  haproxy-healthcheck:
    build:
      secrets: [proxy_ca]
secrets:
  proxy_ca:
    file: ${RJ_BUILD_CA}
```

### Outpatient follow-up template

Use the [outpatient follow-up template](config/outpatient-followup/README.md) to provision a fresh instance with its own branding, clinic-scoped coordinator role, and appointment workflow.

### Load the default CHT configuration

The image includes the default configuration archive for initial setup. To upload the checked-in configuration again, install the CLI from the root lockfile with `npm ci`. Enter the CouchDB username and password when prompted.

```bash
read -r -p 'CouchDB user: ' cht_user
read -r -s -p 'CouchDB password: ' cht_password
printf '\n'
./node_modules/.bin/cht --skip-dependency-check --skip-version-check --source=config/default \
  --url="http://${cht_user}:${cht_password}@127.0.0.1:8080" \
  upload-app-settings upload-app-forms upload-collect-forms upload-contact-forms \
  upload-training-forms upload-resources upload-custom-translations \
  upload-extension-libs upload-privacy-policies upload-branding
unset cht_user cht_password
```

Stop the stack with `docker compose -f docker-compose.local.yml down`. Add `--volumes` to discard the local databases and certificate when working with disposable test data.

### Save a report as PDF

Open a visit summary or receipt in **Reports** and choose **Print or save as PDF**. Select **Save as PDF** in the browser print dialog. The export includes the deployment title and logo from CHT Branding, the visible report fields, and any available form images such as a captured signature.

The action uses the signed-in user's existing report access. It requires `can_view_reports` and either `can_export_messages` or `can_export_all`. For offline users, sync the report and its attachments before exporting.

## Using the Core Framework

If you are a developer looking to contribute to the Core Framework, you should follow the [contributor's guide](https://docs.communityhealthtoolkit.org/community/contributing/code/).

Use the standalone Docker Compose setup above to develop or evaluate this snapshot.

You will need to also familiarise yourself with [cht-conf](https://github.com/medic/cht-conf), a tool to manage and configure your apps built using the Core Framework. A brief guide for modifying the config is available [alongside the config](./config/default/GUIDE.md). A more detailed guide is available in [cht-docs](https://docs.communityhealthtoolkit.org/building/).

### Supported Browsers

Currently, the latest versions of Chrome, Chrome for Android and Firefox are functionally supported. We do not support Safari (unreliable implementations of necessary web APIs) and the generic Android browser (unreliable implementations in general). The CHT version support matrix (including older app versions) can be found [in the CHT docs](https://docs.communityhealthtoolkit.org/releases/#supported-versions).

## Contributing

The Core Framework of the [Community Health Toolkit](https://communityhealthtoolkit.org) is powered by people like you. We appreciate your contributions, and are dedicated to supporting the developers who improve the CHT tools whenever possible.

To setup a development environment to contribute to the Core Framework follow the [development instructions](https://docs.communityhealthtoolkit.org/community/contributing/code/core/dev-environment/).

First time contributor? Issues labeled [Good First Issue](https://github.com/kawaho3/rj-cht-core/issues?q=is%3Aissue%20state%3Aopen%20label%3A%22Good%20first%20issue%22) are a great place to start. Have a look at the [First Time Contributors Guide](https://docs.communityhealthtoolkit.org/community/contributing/first-time-contributors/) to get your started! 

Looking for other ways to help? Have a lok at the [starting guides for contributors](https://docs.communityhealthtoolkit.org/community/contributing/)!

The easiest ways to get in touch are by raising issues in the [GitHub repo](https://github.com/kawaho3/rj-cht-core/issues) or [joining the CHT Community Forum](https://forum.communityhealthtoolkit.org).

For more information check out the [community guidelines](https://docs.communityhealthtoolkit.org/community/).

## Copyright

Copyright 2013-2026 Medic Mobile, Inc. <hello@medic.org>

## License

The root project is provided under AGPL-3.0-only. The vendored OpenRosa package is provided under MIT as declared by its upstream package.
