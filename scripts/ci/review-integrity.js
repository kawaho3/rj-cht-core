const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { isDeepStrictEqual: same } = require('node:util');
const ts = require('typescript');
const { parse } = require('yaml');
const { violations } = require('./check-test-selection');

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
const fields = ['Tested commit', 'Verification command', 'Observed result', 'Failure reproduced',
  'Rollout and rollback', 'Unverified items'];
const rows = ['Normal use and saved or exported data', 'Denied, invalid or missing input',
  'Retry, interruption or recovery'];

// Evidence must be visible. Never join fragments across hidden HTML comments.
const visibleText = body => {
  let hidden = false;
  let result = '';
  for (const line of body.split(/\r?\n/)) {
    if (line.includes('<!--')) {
      hidden = true;
    }
    if (!hidden) {
      result += line + '\n';
    }
    if (line.includes('-->')) {
      hidden = false;
    }
  }
  return result;
};

const evidence = ({ body, head, title }, template) => {
  const text = visibleText(body || '');
  const errors = [];
  if (!/\b(?:refs?|fixes|resolves|closes)\s+#\d+\b/i.test(text) ||
    /\b(?:clos(?:e[sd]?)|fix(?:es|ed)?|resolv(?:e[sd]?))\s+(?:kawaho3\/rj-cht-core)?#(?:1|20|28)\b/i
      .test(title + '\n' + text)) {
    errors.push('Link the issue and keep trackers and the permanent guide open');
  }
  const values = fields.map(label => text.split('\n').filter(s => s.startsWith(label + ':'))
    .map(s => s.slice(label.length + 1).trim().replaceAll('\x60', '')));
  for (const [index, entries] of values.entries()) {
    if (entries.length !== 1 || /^(?:n\/?a|todo|tbd|pending|[-.]*|pass(?:ed)?)$/i.test(entries[0])) {
      errors.push('Supply evidence for ' + fields[index]);
    }
  }
  if (!head?.sha || values[0][0] !== head.sha) {
    errors.push('Rerun and update Tested commit to the current full head SHA');
  }
  if (!/\b(?:npm|node|npx|git|bash|docker|make|python3|\.\/scripts)\s+\S+/.test(values[1][0]) ||
    !/\d/.test(values[2][0])) {
    errors.push('Supply an executable command and measured counts');
  }
  if (!/^none\.?$/i.test(values[5][0] || '')) {
    errors.push('Outstanding verification. Record the owner and keep this PR open until every requirement passes');
  }
  for (const label of rows) {
    const line = text.split('\n').find(s => s.startsWith('| ' + label + ' |'));
    const cells = line?.split('|').slice(2, -1).map(s => s.trim());
    if (cells?.length !== 3 || cells.some(cell => cell.length < 3 || /^(n\/?a|todo|tbd|pending)$/i.test(cell))) {
      errors.push('Missing acceptance evidence for ' + label);
    }
  }
  const checklist = template.split('\n').filter(s => s.startsWith('- [ ] I '));
  if (checklist.length < 6 || checklist.some(s => !text.replaceAll('[X]', '[x]').split('\n')
    .includes(s.replace('[ ]', '[x]')))) {
    errors.push('Complete all mandatory regression checklist items');
  }
  return errors;
};

const analyze = (path, text) => {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const cases = [];
  const errors = source.parseDiagnostics.map(d => String(d.messageText));
  // Resolve a uniquely named local helper only inside its lexical scope.
  // A helper name alone, an unrelated callback or a recursive call cannot count as proof.
  const helpers = new Map();
  const findHelpers = node => {
    const value = ts.isVariableDeclaration(node) ? node.initializer : node;
    if (node.name && value?.body && (ts.isArrowFunction(value) || ts.isFunctionExpression(value) ||
      ts.isFunctionDeclaration(value))) {
      const key = node.name.getText();
      const scope = ts.findAncestor(node, n => ts.isBlock(n) || ts.isSourceFile(n));
      helpers.set(key, helpers.has(key) ? null : { body: value.body, scope });
    }
    ts.forEachChild(node, findHelpers);
  };
  findHelpers(source);
  const visiting = new Set();
  const visit = (node, active) => {
    if (ts.isCallExpression(node)) {
      const name = node.expression.getText().replace(/\s+/g, '');
      const args = node.arguments;
      if (/^(it|test|specify|describe|suite|context)$/.test(name)) {
        if (args.some(arg => ts.isObjectLiteralExpression(arg) && arg.properties.some(p => {
          return /^(?:skip|todo|only)$/.test(p.name?.getText().replace(/['"]/g, ''));
        }))) {
          errors.push('disabled or focused test options');
        }
        if (/^(it|test|specify)$/.test(name)) {
          active = { title: args[0]?.getText(), total: 0, precise: 0 };
          cases.push(active);
          const action = args.at(-1);
          if (args.length < 2 || ts.isObjectLiteralExpression(action) ||
            (action.body && ts.isBlock(action.body) && !action.body.statements.length)) {
            errors.push('empty test');
          }
        }
      }
      const helper = helpers.get(name);
      if (active && helper && !visiting.has(helper) && ts.findAncestor(node, n => n === helper.scope)) {
        visiting.add(helper);
        visit(helper.body, active);
        visiting.delete(helper);
      }
      const assertionName = name.replace(/^chai\./, '');
      if (active && /^(?:expect(?:Async)?|assert(?:\.\w+)?|sinon\.assert\.\w+)$/.test(assertionName)) {
        active.total++;
        let chain = node;
        while (ts.isPropertyAccessExpression(chain.parent) || ts.isCallExpression(chain.parent)) {
          chain = chain.parent;
        }
        const assertion = chain.getText().slice(node.getText().length);
        if (assertionName.startsWith('expect') && !assertion) {
          errors.push('missing expectation matcher');
        }
        if (/equal|strictEqual|deepEqual|throws|rejects|match|toBe\(|toHaveBeenCalledWith|calledWith/i
          .test(assertionName.startsWith('expect') ? assertion : assertionName)) {
          active.precise++;
        }
        const actual = args[0]?.getText();
        const selfMatcher = ts.isCallExpression(chain) && ts.isPropertyAccessExpression(chain.expression) &&
          /^(?:eql|equal|equals|eq|toBe|toEqual|toStrictEqual)$/.test(chain.expression.name.text) &&
          chain !== node && actual && actual === chain.arguments[0]?.getText();
        if (selfMatcher || actual === 'true' || (args.length > 1 && actual === args[1].getText()) ||
          (assertionName === 'expect' && args.length && ts.isLiteralExpression(args[0]))) {
          errors.push('constant or self-comparison assertion');
        }
      }
    }
    ts.forEachChild(node, child => visit(child, active));
  };
  visit(source);
  return { cases, errors };
};

const inspectTests = (path, before, after) => {
  const old = analyze(path, before);
  const next = analyze(path, after);
  const errors = [...violations(path, after), ...next.errors];
  for (const error of old.errors) {
    const index = errors.indexOf(error);
    if (index !== -1) {
      errors.splice(index, 1);
    }
  }
  const remaining = [...next.cases];
  for (const test of old.cases) {
    const index = remaining.findIndex(candidate => candidate.title === test.title);
    if (index < 0) {
      errors.push('removed or renamed regression ' + test.title);
    } else {
      const [updated] = remaining.splice(index, 1);
      if (updated.total < test.total || updated.precise < test.precise) {
        errors.push('weakened assertions in ' + test.title);
      }
    }
  }
  for (const test of remaining) {
    if (!test.total && !path.includes('wdio-spec') && !path.includes('integration/')) {
      errors.push('new test needs an explicit assertion ' + test.title);
    }
  }
  return errors;
};

// Compare static suite registrations without loading any code from the PR. The same path can
// occur in both an exclusion list and a mandatory suite, so retain its full property path.
const selection = (path, text) => {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const entries = new Set();
  const filters = [];
  const visit = (node, keys) => {
    if (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) {
      const key = node.name.text || node.name.getText();
      keys = [...keys, key];
      const value = node.initializer;
      if (/^(?:ignore|exclude|allIgnore|grep|invert|fgrep)$/.test(key) ||
        (/^(?:spec|specs|suites)$/.test(key) && (!value ||
          (!ts.isArrayLiteralExpression(value) && !ts.isObjectLiteralExpression(value))))) {
        filters.push([keys, value?.getText()]);
      }
    }
    if (ts.isStringLiteralLike(node) && ts.isArrayLiteralExpression(node.parent)) {
      const suiteList = /\/(?:suites|specs)\.js$/.test(path) || keys.includes('suites') ||
        keys.includes('specs') || keys.includes('spec');
      if (suiteList) {
        entries.add(JSON.stringify([...keys, node.text]));
        if (node.text.startsWith('!')) {
          filters.push([keys, node.text]);
        }
      }
    }
    ts.forEachChild(node, child => visit(child, keys));
  };
  visit(source, []);
  return { entries, filters };
};

const inspectWorkflow = (before, after) => {
  const old = parse(before) || { jobs: {} };
  const next = parse(after);
  const errors = [];
  if (!next?.jobs || !next.on) {
    return ['missing workflow or triggers'];
  }
  if (!same(old.env, next.env) || !same(old.defaults, next.defaults)) {
    errors.push('changed workflow environment or execution defaults');
  }
  for (const event of Object.keys(old.on || {})) {
    if (!(event in next.on) || !same(old.on[event], next.on[event])) {
      errors.push('disabled or filtered trigger ' + event);
    }
  }
  for (const [id, job] of Object.entries(old.jobs)) {
    const updated = next.jobs[id];
    if (!updated || updated.if !== job.if || updated['continue-on-error'] !== job['continue-on-error'] ||
      !same(job['runs-on'], updated['runs-on']) || !same(job.outputs, updated.outputs) ||
      !same(job.with, updated.with) || !same(job.defaults, updated.defaults) ||
      !same(job.env, updated.env) ||
      !same(job.needs, updated.needs) || !same(job.strategy?.matrix, updated.strategy?.matrix) ||
      updated.uses !== job.uses || updated.name !== job.name) {
      errors.push('removed or changed required job ' + id);
      continue;
    }
    let cursor = 0;
    for (const step of job.steps || []) {
      const index = updated.steps?.findIndex((s, i) => {
        if (i < cursor) {
          return false;
        }
        const required = s.if === step.if && s['continue-on-error'] === step['continue-on-error'] &&
          s.shell === step.shell && s['working-directory'] === step['working-directory'] &&
          same(step.env, s.env) && step.id === s.id && same(step.with, s.with);
        if (!required || !step.uses) {
          return required && s.run === step.run;
        }
        // Allow a pin refresh, while preserving the action and forbidding mutable refs.
        const pin = /@[a-f0-9]{40}$/i;
        return s.uses === step.uses || (pin.test(step.uses) && pin.test(s.uses) &&
          s.uses.replace(pin, '') === step.uses.replace(pin, ''));
      });
      if (index === undefined || index < 0) {
        errors.push('removed or changed mandatory step in ' + id + ' ' +
          (step.name || step.run?.slice(0, 40)));
      } else {
        cursor = index + 1;
      }
    }
  }
  return errors;
};

const reservedJobs = new Map([
  ['PR quality gate', ['build', 'summary']],
  ['Feature quality gate', ['feature-quality', 'gate']],
  ['Review integrity', ['conventional-commits', 'lint_pr_title']],
  ['Security quality gate', ['codeql', 'gate']],
  ['zizmor', ['zizmor', 'zizmor']],
]);

const inspect = (path, before, after, added) => {
  const errors = [];
  const test = /(?:^|\/)(?:tests?\/.*|[^/]+[.-](?:spec|test))\.[cm]?[jt]sx?$/.test(path);
  const workflow = ['build', 'ci-standalone-verify', 'feature-quality', 'conventional-commits', 'codeql', 'zizmor']
    .some(name => path === '.github/workflows/' + name + '.yml');
  const ciScript = path.startsWith('scripts/ci/');
  if (before && !after && (test || workflow || ciScript || path.startsWith('.github/rulesets/'))) {
    return ['removed protected file'];
  }
  if (test) {
    errors.push(...inspectTests(path, before, after));
  }
  if (before && /(?:^|\/)(?:wdio\.conf|suites|specs|\.mocharc[^/]*)\.js$/.test(path)) {
    const prior = selection(path, before);
    const current = selection(path, after);
    if (!same(prior.filters, current.filters) || [...prior.entries].some(entry => !current.entries.has(entry))) {
      errors.push('removed a test registration or changed a runner filter');
    }
  }
  if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(path) && after) {
    for (const [id, job] of Object.entries(parse(after)?.jobs || {})) {
      const owner = reservedJobs.get(job.name || id);
      if (owner && (path !== '.github/workflows/' + owner[0] + '.yml' || id !== owner[1])) {
        errors.push('required check name belongs to ' + owner[0] + '.yml');
      }
    }
  }
  if (workflow && (path.endsWith('ci-standalone-verify.yml') || 'merge_group' in (parse(before)?.on || {}))) {
    errors.push(...inspectWorkflow(before, after));
  }
  if (/^(?:nyc\.config|karma-unit.*\.conf|\.mocharc.*)\.js$/.test(path.split('/').at(-1))) {
    for (const key of ['lines', 'branches', 'statements', 'functions']) {
      const pattern = new RegExp('\\b' + key + ':\\s*(\\d+(?:\\.\\d+)?)', 'g');
      const previous = [...before.matchAll(pattern)];
      const current = [...after.matchAll(pattern)];
      if (previous.some((match, i) => !current[i] || Number(current[i][1]) < Number(match[1]))) {
        errors.push('reduced ' + key + ' coverage');
      }
    }
    const flags = ['checkCoverage', 'failZero', 'forbidOnly', 'forbidPending', 'failOnSkippedTests',
      'failOnEmptyTestSuite'];
    for (const flag of flags) {
      const enabled = new RegExp(flag + ':\\s*true');
      if (enabled.test(before) && !enabled.test(after)) {
        errors.push('disabled ' + flag);
      }
    }
    if (/reporters:\s*\[[^\]]*['"]coverage['"]/.test(before) &&
      !/reporters:\s*\[[^\]]*['"]coverage['"]/.test(after)) {
      errors.push('removed coverage reporting');
    }
    if (/\b(?:exclude|skipFilesWithNoCoverage|codeCoverageExclude)\s*:/.test(added)) {
      errors.push('changed coverage exclusions');
    }
  }
  const manifest = /(?:^|\/)package\.json$/.test(path);
  if (manifest && before) {
    const scripts = JSON.parse(after || '{}').scripts || {};
    for (const [key, value] of Object.entries(JSON.parse(before).scripts || {})) {
      if (/^(check:|test|unit|ci-|lint|wdio|integration|build)/.test(key) &&
        scripts[key] !== value && (!scripts[key]?.startsWith(value + ' && ') ||
          /\|\||[;\n]/.test(scripts[key].slice(value.length)))) {
        errors.push('removed or replaced verification command ' + key);
      }
    }
  }
  const disabled = /^\s*(?:continue-on-error:\s*true|set \+e|if:\s*(?:\$\{\{\s*)?false)/m.test(added);
  const ignored = /\|\|\s*(?:true|:|exit 0)\s*$/m.test(added);
  if ((ciScript || path.startsWith('.github/workflows/') || manifest) && (disabled || ignored)) {
    errors.push('suppressed CI failure');
  }
  if (/\.[cm]?[jt]sx?$/.test(path) && /(?:\/\/|\/\*)\s*(?:eslint-disable|@ts-(?:ignore|nocheck)|(?:istanbul|c8) ignore)/
    .test(added)) {
    errors.push('new lint, type or coverage suppression');
  }
  if (!test && /^(?:core|api|sentinel|admin|webapp|shared-libs)\//.test(path) && /\.[jt]s$/.test(path) &&
    (/throw (?:new )?Error\(['"\x60](?:todo|not implemented)|\b(?:TODO|FIXME)\b/i.test(added) ||
      /catch\s*(?:\([^)]*\))?\s*\{\s*\}|return\s+\{\s*(?:ok|success):\s*true\s*\}\s*;\s*\/\/\s*(?:stub|mock)/i
        .test(added))) {
    errors.push('possible placeholder or swallowed error');
  }
  return errors;
};

const check = base => {
  if (!/^[a-f0-9]{40}$/.test(base)) {
    throw new Error('Expected a full base SHA');
  }
  git('diff', '--check', base, '--');
  const prior = new Set(git('ls-tree', '-r', '-z', '--name-only', base).split('\0'));
  const changed = git('diff', '--no-renames', '--name-only', '-z', base, '--').split('\0').filter(Boolean);
  const errors = [];
  for (const file of changed) {
    if (!/\.(?:[cm]?[jt]sx?|sh|ya?ml|json)$/.test(file) || file.endsWith('package-lock.json')) {
      continue;
    }
    if (fs.existsSync(file) && !fs.lstatSync(file).isFile()) {
      throw new Error('Expected regular file ' + file);
    }
    const before = prior.has(file) ? git('show', base + ':' + file) : '';
    const after = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    const added = git('diff', '--no-renames', '-U0', base, '--', file).split('\n')
      .filter(line => line.startsWith('+') && !line.startsWith('+++')).map(line => line.slice(1)).join('\n');
    errors.push(...inspect(file, before, after, added).map(reason => file + ' — ' + reason));
  }
  if (process.env.GITHUB_EVENT_NAME === 'pull_request') {
    const pr = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')).pull_request;
    const template = '.github/PULL_REQUEST_TEMPLATE.md';
    const checklist = prior.has('scripts/ci/review-integrity.js') ?
      git('show', base + ':' + template) : fs.readFileSync(template, 'utf8');
    errors.push(...evidence(pr, checklist));
  }
  if (errors.length) {
    throw new Error(errors.join('\n'));
  }
  console.log('Reviewed ' + changed.length + ' changed files against ' + base);
};

if (require.main === module) {
  check(process.argv[2]);
}

module.exports = { fields, rows, evidence, inspect, inspectWorkflow };
