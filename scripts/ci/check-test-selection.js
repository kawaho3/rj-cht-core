const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const ts = require('typescript');

// The browser jobs discover specs by glob. A removed spec must not leave a feature untested.
const browserCoverage = [
  ['admin/src/js/controllers/webhooks.js', 'admin/tests/unit/controllers/webhooks.spec.js'],
  [
    'webapp/src/ts/modules/analytics/kpi-dashboard.component.ts',
    'webapp/tests/karma/ts/modules/analytics/kpi-dashboard.component.spec.ts',
  ],
  [
    'webapp/src/ts/modules/reports/report-pdf.component.ts',
    'webapp/tests/karma/ts/modules/reports/report-pdf.component.spec.ts',
  ],
  [
    'webapp/web-components/cht-form/src/voice-entry.directive.ts',
    'webapp/web-components/cht-form/tests/karma/app.component.spec.ts',
  ],
  [
    'webapp/web-components/cht-form/src/app.component.ts',
    'tests/integration/cht-form/default/answer-roundtrip.wdio-spec.js',
  ],
];

const missingSpecs = tracked => browserCoverage
  .filter(([source, spec]) => tracked.has(source) && !tracked.has(spec))
  .map(([source, spec]) => `${source} requires ${spec}`);

// These conditional cases still run in the matching viewport or with a usable SMS sandbox.
// Match the guard as well as the file so an unconditional skip in either file still fails.
const allowed = (file, node, method) => {
  if (method === 'describe.skip') {
    return file === 'tests/e2e/default/sms/africas-talking.wdio-spec.js' &&
      ts.isConditionalExpression(node.parent) && node.parent.whenFalse === node &&
      node.parent.condition.getText() === 'CREDENTIAL_PASS_OUTGOING';
  }
  if (method !== 'this.skip') {
    return false;
  }
  const guard = ts.findAncestor(node, ts.isIfStatement);
  if (file === 'tests/e2e/visual/contacts/contact-user-management.wdio-spec.js') {
    return guard?.expression.getText() === '!await isMobile()';
  }
  return file === 'tests/e2e/default/sms/africas-talking.wdio-spec.js' &&
    guard?.expression.getText() === '!await isSandboxUsable()';
};

const violations = (file, text) => {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const errors = [];
  const visit = node => {
    let method;
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const property = ts.isPropertyAccessExpression(node) ? node.name : node.argumentExpression;
      const owner = node.expression.getText();
      if (/^(describe|it|test|context|suite|this)$/.test(owner) && /^(only|skip|todo)$/.test(property.text)) {
        method = owner + '.' + property.text;
      }
    } else if (ts.isCallExpression(node)) {
      const name = node.expression.getText();
      if (/^(xit|xtest|xcontext|xdescribe|fit|fdescribe)$/.test(name)) {
        method = name;
      } else if (name === 'it' && node.arguments.length < 2) {
        method = 'missing test body';
      }
    }
    if (method && !allowed(file, node, method)) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart());
      errors.push(`${file}:${line + 1} — ${method}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return errors;
};

const check = () => {
  const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
    .split('\0');
  const paths = tracked
    .filter(file => /(?:^|\/)(?:tests?\/.*|[^/]+[.-]spec)\.[cm]?[jt]sx?$/.test(file))
    .filter(file => !file.startsWith('vendor/') && !file.startsWith('tests/performance/apdex-score/'));
  if (!paths.length) {
    throw new Error('No tracked tests found');
  }
  const errors = missingSpecs(new Set(tracked)).concat(
    paths.flatMap(file => violations(file, fs.readFileSync(file, 'utf8')))
  );
  console.log(`Checked ${paths.length} test files for focused and disabled tests.`);
  if (errors.length) {
    console.error(errors.join('\n'));
    throw new Error('Restore missing specs and remove focused, disabled or empty test declarations.');
  }
};

if (require.main === module) {
  check();
}

module.exports = { violations, missingSpecs };
