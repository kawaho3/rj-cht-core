function(doc) {
  if (doc.type !== 'task' || !doc.emission || doc.emission.deleted ||
      (doc.state !== 'Ready' && doc.state !== 'Completed')) {
    return;
  }

  // Group before returning results. One case can have several tasks and several workers.
  const emitFor = function(scope) {
    const contact = doc.emission.forId || doc.owner;
    if (doc.state === 'Completed') {
      // A resolved task may also mean cancellation. Verify its linked outcome separately.
      if (typeof contact === 'string' && contact && Array.isArray(doc.emission.actions)) {
        doc.emission.actions.forEach(function(action) {
          const source = action && action.content && action.content.source_id;
          if (typeof source === 'string' && source && action.type === 'report' &&
              typeof action.form === 'string' && action.form) {
            emit([scope, 'follow-up', contact, source, action.form]);
          }
        });
      }
      return;
    }
    if (typeof contact === 'string' && contact) {
      emit([scope, 'case', contact]);
    }
    const due = doc.emission.dueDate;
    if (typeof due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(due)) {
      const date = new Date(due);
      if (!isNaN(date.getTime()) && date.toISOString().slice(0, 10) === due) {
        emit([scope, 'due', due]);
      }
    }
  };

  // The null prefix is for online, instance-wide analytics. Never infer a user for unassigned tasks.
  emitFor(null);
  if (typeof doc.user === 'string' && doc.user) {
    emitFor(doc.user);
  }
}
