function(doc) {
  if (doc.type === 'visit_payment' && doc.status === 'queued') {
    emit([doc.mode, doc.account_id, doc.retry_at], null);
  }
}
