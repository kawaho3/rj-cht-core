function(doc) {
  if (doc.type === 'task:outbound' && Array.isArray(doc.queue)) {
    doc.queue.forEach(function(name) {
      emit([name, 'queued'], 1);
    });
  }
  if (doc.type === 'info' && Array.isArray(doc.completed_tasks)) {
    doc.completed_tasks.forEach(function(task) {
      if (task && task.type === 'outbound' && typeof task.timestamp === 'number') {
        emit([task.name, 'delivered'], task.timestamp);
      }
    });
  }
}
