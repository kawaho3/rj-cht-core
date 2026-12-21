const current = async (db, id) => {
  try {
    return await db.get(id);
  } catch (err) {
    if (err.status !== 404) {
      throw err;
    }
  }
};

// A previous test run or a deployment can already have this language installed.
// Re-read the active revision on teardown, including a deleted document's tombstone.
const captureTranslation = async (db, id) => {
  const original = await current(db, id);
  return async () => {
    const latest = await current(db, id);
    if (!original) {
      if (latest) {
        await db.remove(latest);
      }
      return;
    }
    if (original._rev === latest?._rev) {
      return;
    }
    const { rows: [row] } = await db.allDocs({ keys: [id] });
    if (!row?.value?.rev || (latest ? latest._rev !== row.value.rev : !row.value.deleted)) {
      throw new Error('Language revision changed during cleanup');
    }
    await db.put({ ...original, _rev: row.value.rev });
  };
};

const restoreAll = async tasks => {
  const results = await Promise.allSettled(tasks.map(task => Promise.resolve().then(task)));
  const failures = results.filter(result => result.status === 'rejected');
  if (failures.length) {
    throw new globalThis.AggregateError(failures.map(result => result.reason), 'Language cleanup failed');
  }
};

// Keep request URLs, query strings, document IDs and response bodies out of CI logs.
const navigationTiming = () => {
  const [navigation] = performance.getEntriesByType('navigation');
  const resources = performance.getEntriesByType('resource');
  return {
    readyMs: Math.round(navigation?.domContentLoadedEventEnd || 0),
    responseMs: Math.round(navigation?.responseEnd || 0),
    requests: resources.length,
    slowestMs: Math.round(resources.reduce((max, item) => Math.max(max, item.duration), 0))
  };
};

module.exports = { captureTranslation, restoreAll, navigationTiming };
