const { randomInt } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');

const unavailable = () => Object.assign(new Error('Field sync unavailable'), { status: 503 });

// A slow storage request must not stall a pull. Keep counting timed-out calls until they really settle.
const withDeadline = async (promise, ms = 350) => {
  let timer;
  try {
    return await Promise.race([promise, new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(unavailable()), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
};

const createAdapter = (db, health) => {
  let failures = [];
  let nextProbe = 0;
  let outstanding = 0;

  const invoke = async operation => {
    if (outstanding >= 128) {
      throw unavailable();
    }
    outstanding++;
    const request = Promise.resolve().then(operation).finally(() => outstanding--);
    return withDeadline(request);
  };

  const call = async operation => {
    const now = Date.now();
    if (nextProbe) {
      if (now < nextProbe) {
        throw unavailable();
      }
      // One half-open probe against the actual backing database per process.
      nextProbe = now + 15000;
      await invoke(() => db.sentinel.info());
      failures = [];
      nextProbe = 0;
    }
    for (let attempt = 0; ; attempt++) {
      try {
        return await invoke(operation);
      } catch (err) {
        if (err.status !== 429 && !(err.status >= 500 && err.status < 600)) {
          throw err;
        }
        const time = Date.now();
        failures = failures.filter(at => time - at < 30000);
        failures.push(time);
        if (failures.length >= 5) {
          nextProbe = time + 15000;
        }
        if (nextProbe || attempt === 3 || time - now >= 300) {
          throw unavailable();
        }
        await sleep(randomInt(5, 15) * (2 ** attempt));
      }
    }
  };

  return {
    read: id => call(() => db.sentinel.get(id)),
    write: doc => call(() => db.sentinel.put(doc)),
    count: username => call(() => health.getLastDocumentCount(username)),
    sequence: () => call(() => db.medic.info()).then(info => info.update_seq),
  };
};

module.exports = { createAdapter, withDeadline };
