'use strict';

const { setTimeout: delay } = require('node:timers/promises');

// After all three nodes restart, the proxy may accept traffic before CouchDB has a
// quorum. Retry only transient reads, keeping the whole recovery budget bounded.
const waitForDatabase = async (read, { now = Date.now, pause = delay } = {}) => {
  const deadline = now() + 30000;
  let failure;
  while (now() < deadline) {
    const remaining = Math.max(1, deadline - now());
    const signal = AbortSignal.timeout(Math.min(3000, remaining));
    try {
      return await read({ path: '/', signal });
    } catch (err) {
      const timedOut = err.name === 'TimeoutError' ||
        (signal.aborted && signal.reason?.name === 'TimeoutError' && err.name === 'AbortError');
      if (!timedOut && ![500, 502, 503, 504].includes(err.status)) {
        throw err;
      }
      failure = err;
      await pause(Math.min(500, Math.max(0, deadline - now())));
    }
  }
  throw new Error('The proxied database did not recover within 30 seconds', { cause: failure });
};

module.exports = waitForDatabase;
