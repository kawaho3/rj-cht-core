const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { promisify } = require('node:util');
const execute = promisify(require('node:child_process').execFile);
const budget = require('../../scripts/ci/performance-budget');
const { matchesRule } = require('../../scripts/form-builder/public/rule');
const { normalizePhoneNumber, buildWhatsAppUrl } = require('../../shared-libs/outbound/src/whatsapp-cloud');

test('phone and API destination normalization preserve the reviewed recipient and server', () => {
  assert.equal(normalizePhoneNumber('+1 (202) 555-0185'), '12025550185');
  assert.throws(() => normalizePhoneNumber(-12025550185), /Invalid/);
  const config = { phone_number_id: '1234567', api_version: 'v21.0' };
  assert.equal(buildWhatsAppUrl(config), 'https://graph.facebook.com/v21.0/1234567/messages');
  assert.throws(() => buildWhatsAppUrl({ ...config, base_url: 'https://example.invalid' }), /not approved/);
});

test('form comparisons reject partial values and unsafe integers on every platform', () => {
  const rule = { operator: '>=', value: 4 };
  assert.equal(matchesRule(rule, 'integer', '4'), true);
  assert.equal(matchesRule(rule, 'integer', '4.1'), false);
  assert.equal(matchesRule(rule, 'integer', '9007199254740993'), false);
  assert.equal(matchesRule(rule, 'integer', '4 people'), false);
  assert.equal(matchesRule({ operator: '===', value: 'yes' }, 'yes/no', 'no'), false);
});

const series = (name, n, duration) => Array.from({ length: n }, () => ({ name, duration }));
const data = [
  series('initial replication', 2, 9000),
  series('initial replication with tasks', 3, 18000),
  series('contacts - third load', 5, 300),
  series('reports - third load', 5, 420),
  series('tasks - third load', 5, 2000),
];

test('concurrent WDIO workers cannot overwrite measurements or reuse previous runs', async t => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'cht performance '));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const dir = budget.start(parent);
  const worker = 'require(process.argv[1]).save(process.argv[2], JSON.parse(process.argv[3]))';
  const file = require.resolve('../../scripts/ci/performance-budget');
  await Promise.all(data.map(batch => execute(process.execPath, ['-e', worker, file, dir, JSON.stringify(batch)])));
  const measurements = budget.collect(dir);
  const byName = (a, b) => a.name.localeCompare(b.name);
  assert.deepEqual(measurements.sort(byName), data.flat().sort(byName));
  assert.throws(() => budget.collect(budget.start(parent)), /expected 2 samples/);
  budget.save(dir, data[4]);
  assert.throws(() => budget.collect(dir), /expected 5 samples, got 10/);
});

test('WDIO rejects lost workers, unfinished entries, memory overruns and slow repeated interactions', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cht-peak-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'part.json'), JSON.stringify({ entries: data.flat(), peakKiB: 1600000 }));
  assert.throws(() => budget.collect(root), /1536 MiB RSS/);
  assert.throws(() => budget.verify(data[3]), /initial replication/);
  assert.throws(() => budget.verify([...data.flat(), { name: 'unfinished' }]), /unfinished/);
  const slow = data.flat().map(s => s.name.startsWith('contacts') ? { ...s, duration: 1501 } : s);
  assert.throws(() => budget.verify(slow), /contacts - third load exceeded 1500/);
});

test('performance retries preserve diagnostics without duplicating successful worker measurements', t => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'cht-retry-'));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const dir = budget.start(parent);
  const sample = [{ name: 'initial replication with tasks', duration: 100 }];
  budget.saveAttempt(dir, [sample], 1);
  assert.equal(fs.readdirSync(dir).length, 0);
  const failures = dir + '-failed-attempts';
  const [file] = fs.readdirSync(failures);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(failures, file), 'utf8')).entries, sample);
  assert.throws(() => budget.collect(dir), /expected 2 samples/);
  assert.throws(() => budget.saveAttempt(dir, [sample], undefined), /runner outcome/);
  assert.throws(() => budget.saveAttempt(dir, [], 0), /no suites/);
  budget.saveAttempt(dir, [sample], 0);
  assert.equal(fs.readdirSync(dir).length, 1);
  assert.throws(() => budget.collect(dir), /expected 2 samples/);
});
