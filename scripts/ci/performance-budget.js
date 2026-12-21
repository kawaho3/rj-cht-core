const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const path = require('node:path');

// Conservative ceilings for the seeded WDIO dataset on both hosted Chrome versions.
// Sample cardinality is intentional. A missing worker must never improve the median.
const budgets = {
  'initial replication': [2, 30000],
  'initial replication with tasks': [3, 45000],
  'contacts - third load': [5, 1500],
  'reports - third load': [5, 2000],
  'tasks - third load': [5, 5000],
};

const start = root => {
  fs.mkdirSync(root, { recursive: true });
  return fs.mkdtempSync(path.join(root, 'performance-'));
};

// Reporter callbacks are synchronous. Never read/modify/write another worker's result.
const save = (dir, entries) => {
  const file = path.join(dir, randomUUID() + '.json');
  fs.writeFileSync(file, JSON.stringify({ entries, peakKiB: process.resourceUsage().maxRSS }), { flag: 'wx' });
};

const saveAttempt = (dir, suites, failures) => {
  if (!Number.isSafeInteger(failures) || failures < 0) {
    throw new Error('Missing WDIO runner outcome');
  }
  if (failures === 0 && !suites.length) {
    throw new Error('Successful WDIO worker returned no suites');
  }
  const output = failures ? dir + '-failed-attempts' : dir;
  if (failures) {
    fs.mkdirSync(output, { recursive: true });
    console.warn('Preserving failed WDIO attempt with ' + failures + ' failures in ' + output);
  }
  for (const entries of suites) {
    save(output, entries);
  }
};

const verify = samples => {
  for (const { name, duration } of samples) {
    if (!name || !Number.isFinite(duration) || duration <= 0) {
      throw new Error('Invalid or unfinished measurement for ' + name);
    }
  }
  for (const [name, [count, limit]] of Object.entries(budgets)) {
    const times = samples.filter(s => s.name === name).map(s => s.duration).sort((a, b) => a - b);
    if (times.length !== count) {
      throw new Error(name + ' expected ' + count + ' samples, got ' + times.length);
    }
    // Upper median for even counts.
    if (times[Math.floor(count / 2)] > limit) {
      throw new Error(name + ' exceeded ' + limit + ' ms. Samples in ms ' + times.join(', '));
    }
  }
};

const collect = dir => {
  const parts = fs.readdirSync(dir).map(file => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')));
  for (const { peakKiB, entries } of parts) {
    if (!Number.isFinite(peakKiB) || peakKiB <= 0 || peakKiB > 1536 * 1024 || !entries?.length) {
      throw new Error('Missing measurements or WDIO worker exceeded 1536 MiB RSS');
    }
  }
  const samples = parts.flatMap(part => part.entries);
  verify(samples);
  console.log('WDIO worker peak KiB', Math.max(...parts.map(part => part.peakKiB)));
  return samples;
};

module.exports = { start, save, saveAttempt, verify, collect };
