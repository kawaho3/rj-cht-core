module.exports = [
  {
    name: 'outpatient-followup',
    title: 'outpatient.followup.task',
    appliesTo: 'reports',
    appliesToType: ['outpatient_appointment'],
    appliesIf: (contact, appointment) => {
      const date = appointment.fields?.appointment_date;
      return Boolean(contact.contact && date && Number.isFinite(Date.parse(date)));
    },
    resolvedIf: (contact, appointment) => contact.reports.some(report => {
      const fields = report.fields;
      return report.form === 'outpatient_outcome' &&
        fields?.appointment_id === appointment._id &&
        report.reported_date >= appointment.reported_date &&
        ['completed', 'cancelled'].includes(fields.outcome);
    }),
    actions: [{ type: 'report', form: 'outpatient_outcome' }],
    events: [{
      id: 'appointment-date',
      start: 1,
      end: 7,
      dueDate: (_event, _contact, appointment) => new Date(`${appointment.fields.appointment_date}T00:00:00`),
    }],
  },
];
