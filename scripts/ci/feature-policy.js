const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const ts = require('typescript');
const { instances, select, specs } = require('./feature-suites');

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
const paths = (...args) => new Set(git(...args).split('\0').filter(Boolean));
const trackedFiles = () => paths('ls-files', '-z');

const inspect = (path, text) => {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const printer = ts.createPrinter({ removeComments: true });
  const cases = [];
  const errors = file.parseDiagnostics.map(d => String(d.messageText));
  const visit = node => {
    if (ts.isCallExpression(node)) {
      const name = node.expression.getText().replace(/\s+/g, '').replace(/\[['"](\w+)['"]\]/g, '.$1');
      if (/^[xf](?:it|test|describe|context)$/.test(name) ||
        /^(?:describe|it|specify|test|suite|context|this)\.(?:skip|todo|only)$/.test(name)) {
        errors.push(name);
      }
      if (['test', 'it', 'specify'].includes(name)) {
        const body = node.arguments.at(-1);
        if (node.arguments.length < 2 || ts.isObjectLiteralExpression(body) || ts.isLiteralExpression(body) ||
          (body.body && ts.isBlock(body.body) && !body.body.statements.length)) {
          errors.push('empty test');
        } else {
          cases.push(printer.printNode(ts.EmitHint.Unspecified, body, file));
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return { cases, errors };
};

const sourceArea = path => {
  if (!/\.[jt]s$/.test(path) || path.endsWith('.d.ts')) {
    return;
  }
  if (path === 'api/server.js') {
    return 'api';
  }
  return path.match(/^(api|sentinel|webapp|admin|shared-libs\/[^/]+)\/src\//)?.[1] ||
    path.match(/^(webapp\/web-components\/[^/]+)\/src\//)?.[1] ||
    path.match(/^(core\/[^/]+)\//)?.[1];
};

const testArea = path => {
  if (/\.(?:spec|wdio-spec)\.[jt]s$/.test(path)) {
    return path.match(/^(api|sentinel|webapp|admin|webapp\/web-components\/[^/]+)\/tests?\//)?.[1] ||
      path.match(/^tests\/integration\/(api|sentinel)\//)?.[1];
  }
};

const validate = ({ selected, changed, tracked, previous, read }) => {
  const mapped = new Set(Object.values(selected).flatMap(specs));
  const isTest = path => testArea(path) || /^shared-libs\/[^/]+\/test\/.*\.[jt]s$/.test(path);
  const candidates = new Set([...mapped, ...[...changed].filter(isTest)]);
  const updated = new Set();
  const errors = [];
  for (const path of candidates) {
    if (!tracked.has(path)) {
      continue;
    }
    const current = inspect(path, read(path));
    if (mapped.has(path) && !current.cases.length) {
      errors.push(path + ' has no runnable tests');
    }
    errors.push(...current.errors.map(error => path + ' — ' + error));
    if (changed.has(path)) {
      const before = inspect(path, previous(path)).cases;
      if (mapped.has(path) && current.cases.length < before.length) {
        errors.push(path + ' lost test cases. Preserve the regression or update its mapping.');
      }
      if (current.cases.some(body => !before.includes(body))) {
        updated.add(path);
      }
    }
  }
  const covered = new Set();
  for (const [name, feature] of Object.entries(selected)) {
    feature.sources.forEach(path => covered.add(path));
    if (feature.sources.some(path => changed.has(path)) && !specs(feature).some(path => updated.has(path))) {
      errors.push(name + ' changed. Add or update a test in ' + specs(feature).join(', '));
    }
  }
  const areas = new Set([...changed].filter(path => !covered.has(path)).map(sourceArea).filter(Boolean));
  for (const area of areas) {
    const matches = path => testArea(path) === area || path.startsWith(area + '/test/') ||
      (area.startsWith('core/') && path.startsWith('api/tests/'));
    if (![...updated].some(matches)) {
      errors.push(area + ' changed without a new or updated test body in its suite.');
    }
  }
  if (errors.length) {
    throw new Error(errors.join('\n'));
  }
  console.log('Verified ' + mapped.size + ' registered specs. Files with new or updated tests: ' + updated.size);
};

const check = base => {
  if (base && !/^[a-f0-9]{40}$/.test(base)) {
    throw new Error('Invalid base SHA');
  }
  if (!base && ['pull_request', 'merge_group', 'push'].includes(process.env.GITHUB_EVENT_NAME)) {
    throw new Error('Missing comparison base');
  }
  const tracked = trackedFiles();
  const prior = base ? paths('ls-tree', '-r', '-z', '--name-only', base) : new Set();
  const changed = base ? paths('diff', '--no-renames', '--name-only', '-z', base, '--') : new Set();
  const selected = select(tracked, prior);
  validate({
    selected, changed, tracked,
    read: path => fs.readFileSync(path, 'utf8'),
    previous: path => prior.has(path) ? git('show', base + ':' + path) : '',
  });
  const result = 'Features under test — ' + Object.keys(selected).join(', ');
  console.log(result);
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, 'instances=' + JSON.stringify(instances(selected)) + '\n');
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, result + '\n');
  }
};

if (require.main === module) {
  check(process.argv[2] || process.env.BASE_SHA);
}

module.exports = { inspect, trackedFiles, validate };
