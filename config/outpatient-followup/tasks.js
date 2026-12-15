const hasOutcome = (contact, appointment, outcome) => contact.reports.some(report => {
  return report.form === 'outpatient_outcome' &&
  !report.errors?.length &&
  report.fields?.appointment_id === appointment._id &&
  report.fields.patient_uuid === appointment.fields.patient_uuid &&
  report.reported_date >= appointment.reported_date &&
  report.fields.outcome === outcome;
});

module.exports = [
  {
    name: 'outpatient-followup',
    title: 'outpatient.followup.task',
    appliesTo: 'reports',
    appliesToType: ['outpatient_appointment'],
    appliesIf: (contact, appointment) => {
      const date = appointment.fields?.appointment_date;
      // Withdrawing the emission cancels a pending task. Resolving it would count a missed visit as completed.
      return Boolean(contact.contact && date && Number.isFinite(Date.parse(date))) &&
        !hasOutcome(contact, appointment, 'cancelled');
    },
    resolvedIf: (contact, appointment) => hasOutcome(contact, appointment, 'completed'),
    actions: [{ type: 'report', form: 'outpatient_outcome' }],
    events: [{
      id: 'appointment-date',
      start: 1,
      end: 7,
      dueDate: (_event, _contact, appointment) => new Date(`${appointment.fields.appointment_date}T00:00:00`),
    }],
  },
];
