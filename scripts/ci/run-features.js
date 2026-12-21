const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const { select, instances } = require('./feature-suites');

const run = (file, ...args) => {
  console.log('::group::' + [file, ...args].join(' '));
  try {
    execFileSync(file, args, { stdio: 'inherit' });
  } finally {
    console.log('::endgroup::');
  }
};

const mocha = (...args) => run('./node_modules/.bin/mocha',
  '--fail-zero',
  '--forbid-pending',
  '--forbid-only',
  ...args);

const server = selected => {
  process.env.UNIT_TEST_ENV = '1';
  const controllers = [];
  for (const [name, { mocha: suites = [] }] of Object.entries(selected)) {
    for (const file of suites) {
      if (file.startsWith('webapp/')) {
        continue;
      }
      const outbound = file.startsWith('shared-libs/outbound/');
      const args = outbound ? ['--require', './shared-libs/outbound/test/setup.js'] : [];
      mocha(file, ...args);
      if (['payments', 'sync', 'archive', 'fhir'].includes(name) && file.startsWith('api/')) {
        controllers.push(file);
      }
    }
  }
  if (controllers.length > 1) {
    mocha(...controllers);
    mocha(...controllers.reverse());
  }
};

const browser = selected => {
  if (selected.sync) {
    const sync = 'webapp/tests/mocha/unit/field-sync.spec.js';
    mocha(sync);
    mocha('webapp/tests/mocha/unit/bootstrapper.spec.js', sync);
  }
  run('npm', 'run', 'unit-admin');
  const chrome = ['--watch=false', '--progress=false', '--browsers=ChromeHeadlessCI'];
  const includes = Object.values(selected).flatMap(feature => feature.chrome || [])
    .filter(file => file.startsWith('webapp/tests/karma/'))
    .map(file => '--include=' + file.replace(/^webapp\//, '../'));
  if (!includes.length) {
    throw new Error('No webapp specs selected');
  }
  // The full webapp coverage thresholds belong to the complete suite, not this subset.
  run('npm', 'run', '--prefix', 'webapp', 'unit', '--', ...chrome, '--code-coverage=false', ...includes);
  run('npm', 'run', '--prefix', 'webapp', 'unit:cht-form', '--', ...chrome);
};

const instance = (selected, name) => {
  if (!instances(selected).includes(name)) {
    throw new Error('Unknown or absent instance suite');
  }
  if (name === 'studio') {
    run('npm', 'ci', '--no-audit', '--no-fund');
  }
  if (name === 'archive' || name === 'fhir') {
    run('npm', 'ci', '--ignore-scripts', '--omit=dev', '--no-audit', '--no-fund');
  }
  const file = selected[name].instance;
  run(file.endsWith('.js') ? 'node' : 'bash', file);
};

const required = ['policy', 'server', 'browser', 'instances'];
const blockers = jobs => [...new Set([...required, ...Object.keys(jobs)])]
  .filter(name => jobs[name]?.result !== 'success');

const gate = jobs => {
  const failed = blockers(jobs);
  const rows = required.map(name => '| ' + name + ' | ' + (jobs[name]?.result || 'missing') + ' |');
  const report = ['## Feature quality gate', '', '| Group | Result |', '| --- | --- |', ...rows, ''].join('\n');
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
  if (failed.length) {
    throw new Error('Required groups did not pass — ' + failed.join(', '));
  }
};

if (require.main === module) {
  const [mode, name] = process.argv.slice(2);
  if (mode === 'gate') {
    gate(JSON.parse(process.env.RESULTS));
  } else {
    const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    const selected = select(new Set(files.split('\0')));
    const runners = { server, browser, instance };
    if (!Object.hasOwn(runners, mode)) {
      throw new Error('Unknown feature suite');
    }
    runners[mode](selected, name);
  }
}

module.exports = { blockers, required };
