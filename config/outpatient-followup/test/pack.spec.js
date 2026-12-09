const assert = require('node:assert/strict');
const sinon = require('sinon');
const rulesEmitter = require('../../../shared-libs/rules-engine/src/rules-emitter');
const pack = require('../../../api/build/default-docs/settings.doc.json');
const branding = require('../../../api/build/default-docs/branding.doc.json');
const appointmentForm = require('../../../api/build/default-docs/form-outpatient_appointment.doc.json');
const outcomeForm = require('../../../api/build/default-docs/form-outpatient_outcome.doc.json');

describe('Outpatient follow-up template', () => {
  const patient = {
    _id: 'synthetic-patient',
    type: 'contact',
    contact_type: 'person',
    name: 'Sample Patient',
    parent: { _id: 'synthetic-clinic' },
  };
  const appointment = {
    _id: 'synthetic-appointment',
    type: 'data_record',
    form: appointmentForm.internalId,
    reported_date: new Date(2026, 5, 1, 9).getTime(),
    fields: { appointment_date: '2026-06-02', patient_uuid: patient._id },
  };
  const outcome = {
    _id: 'synthetic-outcome',
    type: 'data_record',
    form: outcomeForm.internalId,
    reported_date: new Date(2026, 5, 1, 11).getTime(),
    fields: { appointment_id: appointment._id, patient_uuid: patient._id, outcome: 'completed' },
  };

  beforeEach(() => {
    sinon.useFakeTimers(new Date(2026, 5, 1, 12));
    rulesEmitter.initialize({ rules: pack.tasks.rules, rulesAreDeclarative: pack.tasks.isDeclarative });
  });

  afterEach(() => {
    rulesEmitter.shutdown();
    sinon.restore();
  });

  it('packages the clinic-scoped role, branding, and both forms', () => {
    assert.equal(branding.title, 'Outpatient Follow-up');
    assert.equal(pack.roles.outpatient_coordinator.offline, true);
    assert.deepEqual(pack.permissions.can_create_records, ['outpatient_coordinator']);
    assert.deepEqual(pack.permissions.can_edit, ['outpatient_coordinator']);
    assert.deepEqual(pack.permissions.can_view_tasks, ['outpatient_coordinator']);
    assert.deepEqual(pack.contact_types.find(type => type.id === 'person').parents, ['clinic']);
    assert.equal(appointmentForm.context.person, true);
    assert.equal(outcomeForm.context.person, false);
    assert.ok(appointmentForm._attachments.xml.data);
    assert.ok(outcomeForm._attachments.xml.data);
  });

  it('opens a dated task linked to the patient and the triggering appointment', async () => {
    const { tasks } = await rulesEmitter.getEmissionsFor([patient], [appointment]);

    assert.equal(tasks.length, 1);
    const [task] = tasks;
    assert.equal(task.resolved, false);
    assert.equal(task.date.getTime(), new Date(2026, 5, 2).getTime());
    assert.equal(task.readyStart, 1);
    assert.equal(task.readyEnd, 7);
    assert.equal(task.actions[0].form, 'outpatient_outcome');
    assert.equal(task.actions[0].content.source_id, appointment._id);
    assert.equal(task.actions[0].content.contact._id, patient._id);
  });

  it('resolves only the linked appointment when there are multiple appointments', async () => {
    const otherAppointment = { ...appointment, _id: 'other-synthetic-appointment' };

    for (const status of ['completed', 'cancelled']) {
      const savedOutcome = { ...outcome, fields: { ...outcome.fields, outcome: status } };
      const { tasks } = await rulesEmitter.getEmissionsFor([patient], [appointment, otherAppointment, savedOutcome]);

      assert.equal(tasks.length, 2);
      assert.equal(tasks.find(task => task.actions[0].content.source_id === appointment._id).resolved, true);
      assert.equal(tasks.find(task => task.actions[0].content.source_id === otherAppointment._id).resolved, false);
    }
  });

  it('ignores an outcome that predates the appointment report', async () => {
    const earlyOutcome = { ...outcome, reported_date: appointment.reported_date - 1 };
    const { tasks } = await rulesEmitter.getEmissionsFor([patient], [appointment, earlyOutcome]);

    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].resolved, false);
  });
});
