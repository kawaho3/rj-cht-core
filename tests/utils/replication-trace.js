'use strict';

// On a cold cache PouchDB discovers the database immediately before fetching the purge document.
const replicationTrace = (logs, requestId) => {
  if (!/^[0-9a-f]{12}$/.test(requestId)) {
    throw new Error('Invalid request ID');
  }
  const matching = logs.filter(line => line.split(',').includes(requestId));
  const probes = matching.filter(line => line.includes(',GET,/medic-test-purged-cache/,'));
  if (probes.length > 1) {
    throw new Error('Repeated purge cache discovery');
  }
  if (probes.length) {
    const next = matching[matching.indexOf(probes[0]) + 1];
    if (next && !next.includes(',GET,/medic-test-purged-cache/purged-docs-')) {
      throw new Error('Unexpected purge cache discovery order');
    }
    return matching.filter(line => line !== probes[0]);
  }
  return matching;
};

// The collector's data listener appends records before this listener sees the same event.
const waitForTrace = (source, records, complete, timeout = 10000) => new Promise((resolve, reject) => {
  const finish = error => {
    clearTimeout(timer);
    source.removeListener('data', check);
    source.removeListener('close', closed);
    source.removeListener('error', finish);
    if (error) {
      reject(error);
    } else {
      resolve(records.slice());
    }
  };
  const closed = () => finish(new Error('Collector closed before trace completed'));
  const check = () => {
    try {
      if (complete(records)) {
        finish();
      } else if (source.destroyed) {
        closed();
      }
    } catch (error) {
      finish(error);
    }
  };
  const timer = setTimeout(() => finish(new Error('Incomplete request trace')), timeout);
  source.on('data', check);
  source.once('close', closed);
  source.once('error', finish);
  check();
});

module.exports = { replicationTrace, waitForTrace };
