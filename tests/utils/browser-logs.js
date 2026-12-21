const fs = require('node:fs');

const collectors = new WeakMap();

// One subscription per WebDriver session. File capture and a test's in-memory capture
// may both be active. Subscribe before navigating so early CSP failures cannot be lost.
const saveBrowserLogs = async (levels, file, driver = browser) => {
  let collector = collectors.get(driver);
  if (!collector || collector.id !== driver.sessionId) {
    collector = { id: driver.sessionId, sinks: new Map(), entries: [] };
    const record = entry => {
      const level = entry.level === 'warn' ? 'warning' : entry.level;
      const message = '[' + level + '] ' + (entry.type || 'browser') + ' ' + entry.text + '\n';
      for (const [path, selected] of collector.sinks) {
        if (selected.includes(level)) {
          if (path === undefined) {
            collector.entries.push(message);
          } else {
            fs.appendFileSync(path, message);
          }
        }
      }
    };
    if (driver.isBidi) {
      driver.on('log.entryAdded', record);
      try {
        await driver.sessionSubscribe({ events: ['log.entryAdded'] });
      } catch (err) {
        driver.off('log.entryAdded', record);
        throw err;
      }
    } else {
      collector.drain = async () => {
        const entries = await driver.getLogs('browser');
        const severity = { SEVERE: 'error', WARNING: 'warning', DEBUG: 'debug' };
        for (const entry of entries) {
          record({ level: severity[entry.level] || entry.level.toLowerCase(), text: entry.message });
        }
      };
    }
    collectors.set(driver, collector);
  }
  if (file === undefined) {
    collector.entries = [];
  }
  collector.sinks.set(file, levels);
  await driver.url('/');
  await collector.drain?.();
};

const getLogEntries = async (driver = browser) => {
  const collector = collectors.get(driver);
  if (!collector || collector.id !== driver.sessionId || !collector.sinks.has(undefined)) {
    throw new Error('Browser log capture has not started for this session');
  }
  await collector.drain?.();
  return collector.entries.slice();
};

module.exports = { saveBrowserLogs, getLogEntries };
