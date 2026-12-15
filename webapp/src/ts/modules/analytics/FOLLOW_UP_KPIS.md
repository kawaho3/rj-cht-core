# Follow-up dashboard

Open **Analytics → Follow-up dashboard** at `/#/analytics/kpi-dashboard`.
The dashboard uses `medic-client/follow_up_kpis` and `medic-client/follow_up_outcomes`.
Deploy the updated design document, API and webapp together. The API checks the two dashboard
permissions on direct view requests. No reporting targets are required.

## Access and scope

Viewers need both `can_view_analytics` and `can_view_kpi_dashboard`. In the
default configuration, program officers see all available tasks in the instance.
Community health worker supervisors see their own assigned tasks on the device.
The same distinction applies to custom online-only and offline roles. Grant
online-only access only when instance-wide counts are appropriate.

CSV download also requires `can_export_kpi_dashboard` or `can_export_all`.
The default configuration gives program officers the latter permission. To
allow a view-only role to download just these totals, grant the former.

## How the counts work

| Metric | Counting rule |
| --- | --- |
| Active cases | Count each contact with a `Ready` task once in the selected scope. Use `emission.forId` when present, falling back to the task owner. |
| Completed follow-ups | Count a patient’s appointment once when a completed task links it to a valid completion report. Exclude cancellations. |
| Overdue work | Count each `Ready` task with a valid `YYYY-MM-DD` due date before the viewer's local date. Tasks due today are excluded. |

A completed task must have a report action with `content.source_id` pointing to an appointment report.
The source needs a valid `fields.appointment_date` and a matching `fields.patient_uuid`. The action’s form
must match the outcome report. Its `fields.appointment_id` and `fields.patient_uuid` must match the appointment
and task subject. Only `fields.outcome = completed` at or after the appointment report time qualifies.
A linked `cancelled` outcome at or after that time excludes the visit, even if an older rule marked the task
as completed. Pending, invalid, unrelated and predated reports cannot add a visit. Custom forms can use
the same field contract. Purged or unsynced tasks or reports can lower the total.

The view skips deleted emissions and tasks without an emission. **Reload**
refreshes the counts and the date. The CSV contains one row with the displayed
date, scope and three totals. It omits names, record IDs and task details.

## Verify with the seeded browser test

From the repository root with Chrome available, run

```sh
npm run --prefix webapp unit -- --watch=false --browsers=ChromeHeadlessCI \
  --include=../tests/karma/ts/modules/analytics/kpi-dashboard.component.spec.ts
```

The fixture uses 7 April 2026 and two workers who share a contact. Both the
cards and the CSV must show the following values before any new task is added.

| Scope | Active cases | Completed follow-ups | Overdue work |
| --- | ---: | ---: | ---: |
| Personal (Asha) | 2 | 4 | 3 |
| Instance | 4 | 5 | 6 |
