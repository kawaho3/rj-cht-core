const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { evaluate, required } = require('../../scripts/ci/quality-gate');
const { violations, missingSpecs } = require('../../scripts/ci/check-test-selection');

const passing = () => Object.fromEntries(Object.keys(required).map(name => [name, { result: 'success' }]));

test('the gate accepts a complete passing result', () => {
  assert.deepEqual(evaluate(passing()).blockers, []);
});

for (const outcome of ['failure', 'skipped', 'cancelled', 'missing']) {
  test(`the gate blocks every required group when its result is ${outcome}`, () => {
    for (const name of Object.keys(required)) {
      const jobs = passing();
      if (outcome === 'missing') {
        delete jobs[name];
      } else {
        jobs[name].result = outcome;
      }
      const { blockers, summary } = evaluate(jobs);
      assert.deepEqual(blockers, [name]);
      assert.ok(summary.includes(`| ${name} | ${outcome} |`));
    }
  });
}

test('a failed image build explains dependent skips and retains independent failures', () => {
  const jobs = passing();
  jobs.build.result = jobs.translations.result = 'failure';
  jobs.tests.result = jobs['tests-k3d'].result = 'skipped';
  const { blockers, summary } = evaluate(jobs);
  assert.deepEqual(blockers.sort(), ['build', 'tests', 'tests-k3d', 'translations']);
  assert.equal(summary.match(/Blocked by the production image build/g).length, 2);
});

test('new groups cannot fail silently', () => {
  const jobs = { ...passing(), extra: { result: 'failure' } };
  assert.deepEqual(evaluate(jobs).blockers, ['extra']);
});

test('Actions receives a nonzero exit code and an explanation for a blocked suite', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cht-gate-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const file = path.join(tmp, 'summary.md');
  const jobs = passing();
  jobs.standalone.result = 'skipped';
  const run = spawnSync(process.execPath, ['scripts/ci/quality-gate.js'], {
    env: { ...process.env, RESULTS: JSON.stringify(jobs), GITHUB_STEP_SUMMARY: file },
    encoding: 'utf8',
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /::error::Required groups did not pass.*standalone/);
  assert.match(fs.readFileSync(file, 'utf8'), /standalone \| skipped/);
});

test('missing shared-library workspaces fail the test command', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'empty-libs-'));
  t.after(() => fs.rmdirSync(tmp));
  const run = spawnSync('bash', ['scripts/ci/test-shared-libs.sh'], {
    env: { ...process.env, LIBS_DIR: tmp },
    encoding: 'utf8',
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /No shared-library test suites found/);
});

test('a missing browser spec blocks its feature once the implementation lands', () => {
  const files = new Set();
  assert.deepEqual(missingSpecs(files), []);
  files.add('webapp/src/ts/modules/reports/report-pdf.component.ts');
  assert.equal(missingSpecs(files).length, 1);
  files.add('webapp/tests/karma/ts/modules/reports/report-pdf.component.spec.ts');
  assert.deepEqual(missingSpecs(files), []);
});

test('focused, pending and disabled declarations are rejected, including multiline and conditional calls', () => {
  for (const code of [
    'it.only("single", run)', 'describe.skip("suite", run)', 'it["skip"]("case", run)',
    'xit("ignored", run)', 'this.skip()', 'it("pending")', 'describe\n.only("suite", run)',
    '(enabled ? describe : describe.skip)("suite", run)',
  ]) {
    assert.equal(violations('tests/sample.spec.ts', code).length, 1, code);
  }
});

test('test selection ignores prose, ordinary calls and supported viewport guards', () => {
  const file = 'tests/e2e/visual/contacts/contact-user-management.wdio-spec.js';
  assert.deepEqual(violations(file, 'if (!await isMobile()) { this.skip(); }'), []);
  assert.equal(violations(file, 'this.skip();').length, 1);
  assert.deepEqual(violations(file, '// xit()\nit("describe.skip()", () => test(data));'), []);
});
