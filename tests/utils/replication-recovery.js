'use strict';

const verifyReload = async ({ load, refresh, ready, id }) => {
  const before = await load(id);
  if (before?._id !== id || !before._rev || before._deleted) {
    throw new Error('Missing local replication checkpoint');
  }
  await refresh();
  await ready();
  const after = await load(id);
  if (after?._id !== id || after._rev !== before._rev || after._deleted) {
    throw new Error('Local replication checkpoint changed on reload');
  }
};

const withOfflineNetwork = async (throttle, run) => {
  try {
    await throttle('offline');
    await run();
  } finally {
    await throttle('online');
  }
};

module.exports = { verifyReload, withOfflineNetwork };
