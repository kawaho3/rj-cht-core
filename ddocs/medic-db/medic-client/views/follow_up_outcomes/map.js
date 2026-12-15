function(doc) {
  if (doc.type !== 'data_record' || !doc.fields || (doc.errors && doc.errors.length) ||
      typeof doc.reported_date !== 'number' || !isFinite(doc.reported_date)) {
    return;
  }
  const fields = doc.fields;
  const person = fields.patient_uuid;
  if (typeof person !== 'string' || !person) {
    return;
  }
  if (typeof fields.appointment_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fields.appointment_date)) {
    const date = new Date(fields.appointment_date);
    if (!isNaN(date.getTime()) && date.toISOString().slice(0, 10) === fields.appointment_date) {
      emit([person, doc._id], doc.reported_date);
    }
  }
  if (typeof fields.appointment_id === 'string' && fields.appointment_id &&
      (fields.outcome === 'completed' || fields.outcome === 'cancelled')) {
    emit([person, fields.appointment_id, doc.form, fields.outcome], doc.reported_date);
  }
}
