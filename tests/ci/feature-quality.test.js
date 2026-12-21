const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { parse } = require('yaml');
const { features, instances, select, specs } = require('../../scripts/ci/feature-suites');
const { inspect, validate } = require('../../scripts/ci/feature-policy');
const { required, blockers } = require('../../scripts/ci/run-features');

const workflow = name => parse(fs.readFileSync('.github/workflows/' + name + '.yml', 'utf8'));
const check = workflow('feature-quality');
const allFiles = features => new Set(Object.values(features).flatMap(feature => [
  ...feature.sources, ...specs(feature), ...feature.fixtures || [], feature.instance,
].filter(Boolean)));
const installed = Object.fromEntries(Object.entries(features).filter(([, feature]) => !feature.optional));

test('every main PR and merge group runs the gate without path filters or tolerant steps', () => {
  assert.deepEqual(check.on.pull_request, { branches: ['main'] });
  assert.deepEqual(check.on.push, { branches: ['main'] });
  assert.ok('merge_group' in check.on);
  assert.deepEqual(check.permissions, { contents: 'read' });
  assert.deepEqual(required, ['policy', 'server', 'browser', 'instances']);
  assert.deepEqual(check.jobs.gate.needs, required);
  assert.equal(check.jobs.gate.if, 'always()');
  assert.equal(check.jobs.instances.strategy['fail-fast'], false);
  assert.match(check.jobs.instances.strategy.matrix.feature, /fromJSON\(needs.policy.outputs.instances\)/);
  for (const [name, job] of Object.entries(check.jobs)) {
    if (name !== 'gate') {
      assert.equal(job.if, undefined);
    }
    assert.equal(job['continue-on-error'], undefined);
    for (const step of job.steps) {
      assert.equal(step['continue-on-error'], undefined);
      assert.equal(step.if, undefined);
    }
    const command = name === 'instances' ? 'instance' : name;
    const expected = name === 'policy' ? 'feature-policy.js' : 'run-features.js ' + command;
    assert.ok(job.steps.some(step => step.run?.startsWith('node scripts/ci/' + expected)), name);
  }
  const rule = require('../../.github/rulesets/feature-quality.json').rules[0].parameters;
  assert.equal(rule.required_status_checks[0].context, check.jobs.gate.name);
  assert.equal(rule.strict_required_status_checks_policy, true);
});

test('k3d uses a non-privileged HTTPS port for the load balancer and test client', () => {
  const k3d = workflow('build').jobs['tests-k3d'];
  const port = k3d.env?.NGINX_HTTPS_PORT;
  assert.match(port || '', /^\d+$/);
  assert.ok(Number(port) > 1023 && Number(port) <= 65535);
  const client = spawnSync(process.execPath, ['-p', 'require("./tests/constants").BASE_URL'], {
    env: { NGINX_HTTPS_PORT: port }, encoding: 'utf8',
  });
  assert.equal(client.status, 0);
  assert.equal(client.stdout.trim(), 'https://localhost:' + port);
});

test('k3d can fetch the registry after throttling and fails if no image is available', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'registry-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const command = workflow('build').jobs['tests-k3d'].steps.find(step => step.name?.startsWith('Pre-pull registry'));
  assert.ok(command?.run);
  fs.writeFileSync(path.join(dir, 'docker'), [
    '#!/bin/bash',
    'echo "$*"',
    'case "$1 $2" in',
    '  "pull public.ecr.aws/docker/library/registry:2") exit "$MIRROR" ;;',
    '  "pull registry:2") exit "$OFFICIAL" ;;',
    '  "tag public.ecr.aws/docker/library/registry:2") exit "$TAG" ;;',
    '  *) exit 2 ;;',
    'esac',
  ].join('\n'), { mode: 0o700 });
  const run = (mirror, official, tag = 0) => spawnSync('/bin/bash', ['-ec', command.run], {
    env: { PATH: dir, MIRROR: mirror, OFFICIAL: official, TAG: tag }, encoding: 'utf8',
  });
  const first = run(0, 1);
  assert.equal(first.status, 0);
  assert.match(first.stdout, /tag public\.ecr\.aws\/docker\/library\/registry:2 registry:2/);
  const fallback = run(1, 0);
  assert.equal(fallback.status, 0);
  assert.match(fallback.stdout, /pull registry:2/);
  assert.notEqual(run(1, 1).status, 0);
  assert.notEqual(run(0, 0, 1).status, 0);
});

test('the wider build gate keeps its mandatory jobs and desktop and mobile matrix once installed', () => {
  const build = workflow('build').jobs;
  const standalone = workflow('ci-standalone-verify').jobs;
  // The feature workflow can land independently of the standalone build rollout.
  if (build.summary || standalone.required || fs.existsSync('scripts/ci/quality-gate.js')) {
    assert.equal(build.summary.if, 'always()');
    assert.deepEqual(build.summary.needs, ['standalone', 'build', 'config-tests', 'test-cht-form', 'tests-k3d',
      'translations', 'build-generated-docs', 'tests']);
    assert.equal(standalone.required.if, 'always()');
    assert.deepEqual(standalone.required.needs, ['verify', 'browser', 'services']);
    for (const key of build.summary.needs) {
      assert.equal(build[key].if, undefined);
      assert.equal(build[key]['continue-on-error'], undefined);
    }
    const matrix = build.tests.strategy.matrix;
    assert.ok(matrix.cmd.includes('ci-webdriver-default-mobile'));
    for (const cmd of ['ci-webdriver-visual-desktop', 'ci-webdriver-visual-mobile', 'ci-integration-replication']) {
      assert.ok(matrix.include.some(item => item.cmd === cmd), cmd);
    }
    for (const version of ['107', 'latest']) {
      assert.ok(matrix.include.some(item => item.cmd === 'ci-webdriver-default' && item['chrome-version'] === version));
    }
  } else {
    assert.ok(standalone.verify);
  }
});

test('the actual gate exits nonzero for a failed, skipped, cancelled or missing job', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feature-gate-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const summary = path.join(dir, 'summary');
  const passing = Object.fromEntries(required.map(name => [name, { result: 'success' }]));
  const run = results => spawnSync(process.execPath, ['scripts/ci/run-features.js', 'gate'], {
    env: { RESULTS: JSON.stringify(results), GITHUB_STEP_SUMMARY: summary }, encoding: 'utf8',
  });
  assert.equal(run(passing).status, 0);
  for (const result of ['failure', 'skipped', 'cancelled', undefined]) {
    const jobs = { ...passing, instances: result && { result } };
    const attempt = run(jobs);
    assert.equal(attempt.status, 1);
    assert.match(attempt.stderr, /did not pass — instances/);
  }
  assert.deepEqual(blockers({ ...passing, extra: { result: 'failure' } }), ['extra']);
  assert.match(fs.readFileSync(summary, 'utf8'), /instances \| missing/);
});

test('every enabled feature requires every mapped file, including its fresh instance test', () => {
  assert.deepEqual(instances(select(allFiles(installed))), ['outpatient', 'studio', 'fhir']);
  assert.deepEqual(instances(select(allFiles(features))), [
    'outpatient', 'studio', 'payments', 'sync', 'archive', 'fhir',
  ]);
  for (const file of allFiles(features)) {
    const tracked = allFiles(features);
    tracked.delete(file);
    assert.throws(() => select(tracked), /missing required files/, file);
  }
});

test('deleting an entire installed optional feature or landing it without tests fails', () => {
  for (const name of ['payments', 'sync', 'archive']) {
    const base = allFiles(installed);
    const partial = new Set([...base, features[name].sources[0]]);
    assert.throws(() => select(partial), /missing required files/);
    assert.throws(() => select(base, partial), /missing required files/);
  }
});

test('focused, pending and empty tests are detected without matching prose', () => {
  for (const example of ['it.only("x", fn)', 'it["skip"]("x", fn)', 'this.skip()', 'xit("x", fn)',
    'it("pending")', 'fdescribe("x", fn)', 'test.todo("later")', 'it("empty", () => {})']) {
    assert.ok(inspect('file.ts', example).errors.length, example);
  }
  assert.deepEqual(inspect('file.ts', '// it.only()\nit("skip", () => expect(true));').errors, []);
});

const original = 'it("first", () => assert.ok(1));';
const added = 'it("second", () => assert.ok(2));';
const review = (source, spec, text) => validate({
  selected: { pdf: features.pdf }, changed: new Set([source, spec]),
  tracked: new Set([features.pdf.chrome[0], spec]), previous: () => original,
  read: path => path === spec ? text : original,
});

test('mapped changes need a real test edit and retain existing regression cases', () => {
  const [source] = features.pdf.sources;
  const [spec] = features.pdf.chrome;
  assert.throws(() => review(source, spec, original + ' // new comment'), /pdf changed/);
  assert.throws(() => review(source, spec, ''), /lost test cases/);
  assert.throws(() => review(source, 'api/tests/mocha/dummy.spec.js', added), /pdf changed/);
  review(source, spec, original + added);
});

test('a new production component needs tests in the matching service or shared library', () => {
  assert.throws(() => review('api/src/new.js', 'sentinel/tests/unit/foo.spec.js', added), /api changed/);
  assert.throws(() => review('shared-libs/a/src/new.js', 'shared-libs/b/test/foo.js', added), /shared-libs\/a/);
  review('api/src/new.js', 'api/tests/mocha/new.spec.js', added);
  review('shared-libs/a/src/new.js', 'shared-libs/a/test/new.js', added);
  review('README.md', 'README.md', '');
});
