function (doc) {
  if (doc.type !== 'data_record' || !doc.form || !doc.fields || !doc.fields.patient_uuid ||
      doc.errors && doc.errors.length) {
    return;
  }
  var date = doc.fields.appointment_date;
  var appointmentId = doc.fields.appointment_id;
  if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    emit(['appointment', doc.form, date, doc._id], null);
  }
  if (typeof appointmentId === 'string' && appointmentId &&
      (doc.fields.outcome === 'completed' || doc.fields.outcome === 'cancelled') &&
      typeof doc.reported_date === 'number' && isFinite(doc.reported_date)) {
    emit(['outcome', doc.form, appointmentId, doc.fields.patient_uuid, doc.reported_date], null);
  }
}
