const { randomInt } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');

const { SENTINEL_METADATA } = require('@medic/constants');
const { check, filters } = require('./fhir_r4_dhis2_interoperability_bridge_schema');
const { normalize } = require('./profile');

const unavailable = () => Object.assign(new Error('Bridge unavailable'), { status: 503 });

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

const createAdapter = (db, exportDhis) => {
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

  // Cluster sequence tokens are opaque. The changes feed and info() can return different
  // encodings for the same position. Ask CouchDB whether anything is pending instead.
  const stable = async since => {
    if (since === undefined || since === null) {
      throw unavailable();
    }
    const page = await call(() => db.medic.changes({ since, limit: 1, return_docs: true }));
    if (page.results.length) {
      throw unavailable();
    }
    return page.last_seq;
  };

  // A CHW's aggregate must not run ahead of Sentinel or span two CHT revisions.
  const source = async input => {
    const { dataSet, period, orgUnit } = filters(input);
    const checkpoint = await call(() => db.sentinel.get(SENTINEL_METADATA.TRANSITIONS_SEQ));
    const before = await stable(checkpoint.value);
    const date = { from: new Date(Number(period.slice(0, 4)), Number(period.slice(4)) - 1, 15).getTime() };
    const report = await call(() => exportDhis({ dataSet, orgUnit, date })).catch(err => {
      check(err.code !== 400, 'INVALID_FILTERS');
      throw err;
    });
    await stable(before);
    return normalize({ dataSet, period, dataValues: report.dataValues.filter(row => row.orgUnit === orgUnit) });
  };

  return {
    source,
    read: id => call(() => db.sentinel.get(id)),
    write: doc => call(() => db.sentinel.put(doc)),
    sequence: () => call(() => db.sentinel.info()).then(info => info.update_seq),
    watch: (id, since) => db.sentinel.changes({
      doc_ids: [id], since, live: true, return_docs: false, include_docs: true,
    }),
  };
};

module.exports = { createAdapter, withDeadline, unavailable };
