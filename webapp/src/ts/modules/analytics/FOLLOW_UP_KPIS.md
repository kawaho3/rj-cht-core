# Follow-up dashboard

Open **Analytics → Follow-up dashboard** at `/#/analytics/kpi-dashboard`.
The dashboard reads the `medic-client/follow_up_kpis` view. Deploy the updated
design document with the webapp. No reporting targets are required.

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
| Completed follow-ups | Count each `Completed` task in the available records. Purging tasks can lower the total. |
| Overdue work | Count each `Ready` task with a valid `YYYY-MM-DD` due date before the viewer's local date. Tasks due today are excluded. |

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
