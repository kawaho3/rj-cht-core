const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { parse } = require('yaml');
const { evidence, fields, rows, inspect, inspectWorkflow } = require('../../scripts/ci/review-integrity');
const { verify } = require('../../scripts/ci/api-contract');
const { findings } = require('../../scripts/ci/dependency-audit');

const read = path => readFileSync(path, 'utf8');
const template = read('.github/PULL_REQUEST_TEMPLATE.md');
const rules = require('../../.github/rulesets/mandatory-quality.json');
const workflow = name => read('.github/workflows/' + name + '.yml');
const sha = 'f'.repeat(40);

test('the required matrix owns both fresh installations and legacy entry points remain available on demand', () => {
  const { features } = require('../../scripts/ci/feature-suites');
  for (const [name, feature] of [['outpatient-first-boot', 'outpatient'], ['form-builder', 'studio']]) {
    const manual = parse(workflow(name));
    assert.deepEqual(Object.keys(manual.on), ['workflow_dispatch']);
    const entry = features[feature];
    assert.equal(entry.optional, undefined);
    assert.ok(workflow(name).includes(entry.instance));
    assert.ok(entry.mocha.length > 0);
    assert.ok(entry.mocha.every(file => read(file).length > 0));
  }
});

test('the contribution standard uses the same instructions, links and required fields everywhere', () => {
  const section = path => {
    return read(path).match(/<!-- verification-standard:start -->[\s\S]+?verification-standard:end -->/)[0];
  };
  assert.equal(section('AGENTS.md'), section('CONTRIBUTING.md'));
  for (const path of ['AGENTS.md', 'CONTRIBUTING.md', 'scripts/ci/PR_CHECKLIST.md']) {
    assert.match(read(path), /docs\/feature-verification\.md/);
    assert.match(read(path), /issues\/28/);
  }
  for (const label of [...fields, ...rows]) {
    assert.ok(template.includes(label), label);
  }
  const guide = read('docs/feature-verification.md');
  for (const heading of ['Before coding', 'Mandatory for every feature', 'Additional checks', 'Reproduce locally',
    'What failed before', 'Submission and release']) {
    assert.ok(guide.includes(heading), heading);
  }
  for (const path of guide.matchAll(/(?:node |\.\/)(scripts\/[\w./-]+\.(?:js|sh))/g)) {
    assert.ok(read(path[1]).length > 0, path[1]);
  }
});

const completed = () => {
  const values = [sha, 'npm run check:pr', '4 passed, 0 skipped', 'A missing worker lost the first sample',
    'Revert the reporter change and rerun the browser suite', 'None'];
  let body = 'Refs #28\n' + template.replaceAll('- [ ] I ', '- [x] I ');
  fields.forEach((label, index) => {
    body = body.replace(label + ':', label + ': ' + values[index]);
  });
  return body.replaceAll('| | | |', '| node --test | reject invalid data | 1 passed |');
};

test('evidence binds the results to the PR head and preserves tracker issues', () => {
  const check = body => evidence({ body, head: { sha }, title: 'ci(#28): verify' }, template);
  const valid = completed();
  assert.deepEqual(check(valid), []);
  assert.deepEqual(check(valid.replace('None', 'None.')), []);
  assert.ok(check(valid.replace('None', 'None locally. External verification still required.')).length);
  for (const body of [template, valid.replace(sha, 'b'.repeat(40)), valid.replace('Refs #28', 'Fixes #20'),
    valid.replace('None', 'provider unavailable'), valid.replace('- [x] I ', '- [ ] I '),
    valid.replace('node --test |', ' |'), valid.replace('npm run check:pr', 'TBD'),
    valid.replace('4 passed, 0 skipped', 'passed'), '<!-- ' + valid.replaceAll('-->', '') + ' -->']) {
    assert.ok(check(body).length, 'incomplete PR evidence accepted');
  }
});

test('actual workflows expose every required check for main PRs and merge groups', () => {
  const jobs = [];
  for (const file of ['build', 'feature-quality', 'codeql', 'conventional-commits', 'zizmor']) {
    const config = parse(workflow(file));
    assert.ok('pull_request' in config.on && 'merge_group' in config.on);
    assert.ok(!config.on.pull_request?.branches || config.on.pull_request.branches.includes('main'));
    assert.ok(!config.on.pull_request?.paths && !config.on.pull_request?.['paths-ignore']);
    jobs.push(...Object.values(config.jobs).map(job => job.name));
  }
  assert.equal(rules.enforcement, 'active');
  assert.deepEqual(rules.bypass_actors, []);
  assert.deepEqual(rules.conditions.ref_name, { include: ['refs/heads/main'], exclude: [] });
  const status = rules.rules.find(r => r.type === 'required_status_checks').parameters;
  assert.equal(status.strict_required_status_checks_policy, true);
  assert.deepEqual(status.required_status_checks.map(c => c.context).sort(),
    ['Feature quality gate', 'PR quality gate', 'Review integrity', 'Security quality gate', 'zizmor']);
  for (const check of status.required_status_checks) {
    assert.equal(check.integration_id, 15368);
    assert.equal(jobs.filter(name => name === check.context).length, 1);
  }
  const security = parse(workflow('codeql')).jobs;
  assert.deepEqual(security.analyze.strategy.matrix.language, ['javascript-typescript', 'python']);
  assert.deepEqual(security.gate.needs, ['analyze', 'dependencies', 'compatibility']);
  assert.equal(security.gate.if, 'always()');
  assert.ok(parse(workflow('conventional-commits')).on.pull_request.types.includes('edited'));
  assert.match(workflow('build'), /bash scripts\/ci\/check-api.sh/);
  assert.doesNotMatch(workflow('ai-review'), /allow-unsafe-pr-checkout:\s*true/);
});

test('mutating workflow triggers, required steps, guards or matrix coverage raises a blocker', () => {
  const original = workflow('build');
  assert.deepEqual(inspectWorkflow(original, original), []);
  for (const changed of [original.replace('  merge_group:', ''), original.replace('run: npm run lint-translations',
    'run: echo done'), original.replace('if: always()', 'if: false'),
  original.replace("['107', 'latest']", "['latest']"), original.replace('    needs: [standalone,', '    needs: [')]) {
    assert.ok(inspectWorkflow(original, changed).length);
  }
});

test('the final gate must consume the real dependency results, and must run on the intended runner', () => {
  const original = workflow('build');
  const substitute = original.replace('RESULTS: ${{ toJSON(needs) }}', 'RESULTS: "{}"');
  assert.ok(inspectWorkflow(original, substitute).length);
  assert.ok(inspectWorkflow(original, original.replace('runs-on: ubuntu-24.04', 'runs-on: self-hosted')).length);
  const imitation = 'on: [pull_request]\njobs:\n  dummy:\n    name: PR quality gate\n    runs-on: ubuntu-latest\n' +
    '    steps:\n      - run: echo done\n';
  assert.ok(inspect('.github/workflows/unrelated.yaml', '', imitation, imitation).length);
  for (const file of ['build', 'codeql', 'feature-quality', 'conventional-commits', 'zizmor']) {
    const source = workflow(file);
    assert.deepEqual(inspect('.github/workflows/' + file + '.yml', source, source, ''), []);
  }
});

test('deleted tests, lost assertions, literal success, pending options and blank cases fail', () => {
  const file = 'api/tests/mocha/role.spec.js';
  const good = "it('returns the stored role', () => { assert.equal(readRole(), 'admin'); });";
  assert.deepEqual(inspect(file, '', good, good), []);
  for (const replacement of ['', 'doSomething();', good.replace('assert.equal', 'assert.ok'),
    good.replace('assert.equal(readRole(), \'admin\')', 'assert.ok(true)'),
    good.replace('() =>', '{ skip: true }, () =>'), good.replace('it(', 'it.only('),
    good.replace(/assert.equal.*;/, ''), good.replace('readRole()', "'admin'")]) {
    assert.ok(inspect(file, good, replacement, replacement).length, replacement);
  }
});

test('coverage reductions, disabled empty-suite protection, suppressed commands and stubs fail', () => {
  for (const file of ['api/nyc.config.js', 'sentinel/nyc.config.js', 'shared-libs/nyc.config.js',
    'webapp/tests/karma/karma-unit.base.conf.js', 'webapp/web-components/cht-form/tests/karma/karma-unit.conf.js']) {
    const original = read(file);
    const mutation = original.replace(/branches:\s*\d+/, 'branches: 0');
    assert.ok(inspect(file, original, mutation, mutation).length, file);
  }
  const check = (file, old, current) => inspect(file, old, current, current).length;
  assert.ok(check('tests/integration/.mocharc-base.js', 'failZero: true', 'failZero: false'));
  assert.ok(check('admin/tests/karma-unit.conf.js', 'failOnEmptyTestSuite: true', 'failOnEmptyTestSuite: false'));
  assert.ok(check('webapp/tests/karma/karma-unit.base.conf.js', "reporters: ['coverage']", 'reporters: []'));
  assert.ok(check('package.json', '{"scripts":{"test":"mocha"}}', '{"scripts":{"test":"echo mocha"}}'));
  assert.ok(check('scripts/ci/check.sh', 'npm test', 'npm test || true'));
  assert.ok(check('api/src/thing.js', '', "throw new Error('not implemented')"));
  assert.ok(check('api/src/thing.js', '', 'try { save(); } catch (err) {}'));
});

test('field sync helpers count only when the reachable function verifies the failed pull', () => {
  const file = 'webapp/tests/karma/ts/services/replication.service.spec.ts';
  const helper = 'const rejectPull = async msg => { chai.expect((await pull()).message).to.equal(msg); };';
  const call = "it('rejects a partial download', async () => { await rejectPull('incomplete'); });";
  const good = helper + call;
  assert.deepEqual(inspect(file, '', good, good), []);
  for (const bad of ['const rejectPull = async msg => {};', 'const rejectPull = () => rejectPull();',
    'const rejectPull = async () => { chai.expect(await pull()); };', helper.replace('.equal(msg)', '.exist')]) {
    assert.ok(inspect(file, good, bad + call, bad).length);
  }
});

const example = () => ({
  openapi: '3.1.0', info: { title: 'Records', version: '1' },
  paths: { '/record': { get: { operationId: 'read', responses: {
    200: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Record' } } } },
    403: { description: 'Denied' },
  } } } },
  components: { schemas: { Record: { type: 'object', properties: { id: { type: 'string' } } } } },
});

test('API additions work while removed statuses, paths, required inputs and invalid references fail', () => {
  const extended = example();
  extended.components.schemas.Record.properties.label = { type: 'string' };
  assert.equal(verify(example(), extended), 1);
  const removed = example();
  delete removed.paths['/record'].get.responses[403];
  assert.throws(() => verify(example(), removed), /Removed/);
  const changed = example();
  changed.components.schemas.Record.properties.id.type = 'integer';
  assert.throws(() => verify(example(), changed), /Changed/);
  const broken = example();
  delete broken.components.schemas.Record;
  assert.throws(() => verify(example(), broken), /Broken reference/);
  const input = example();
  input.paths['/record'].get.parameters = [{ name: 'new', in: 'query', required: true }];
  assert.throws(() => verify(example(), input), /required/);
  const empty = example();
  empty.paths = {};
  assert.throws(() => verify(example(), empty), /No operations/);
});

test('dependency risk compares the advisory, location and severity and rejects incomplete reports', () => {
  const report = (severity, source) => ({
    auditReportVersion: 2, metadata: { vulnerabilities: { total: 1 }, dependencies: { total: 3 } },
    vulnerabilities: { sample: { severity, nodes: ['node_modules/sample'], via: [{ source }] } },
  });
  const before = findings(report('high', 1));
  assert.equal(before.size, 1);
  assert.equal(findings(report('moderate', 1)).size, 0);
  assert.equal(findings(report('critical', 1)).difference(before).size, 1);
  assert.equal(findings(report('high', 2)).difference(before).size, 1);
  assert.throws(() => findings({ error: 'registry unavailable' }), /complete npm audit/);
  assert.throws(() => findings({ ...report('critical', 1), vulnerabilities: {} }), /complete npm audit/);
});
