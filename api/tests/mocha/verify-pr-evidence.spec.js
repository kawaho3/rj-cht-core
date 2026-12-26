'use strict';

const { expect } = require('chai');
const path = require('path');
const { pathToFileURL } = require('url');

describe('CI Fail-Closed PR Evidence & Diff Validator', () => {
  let validator;

  before(async () => {
    const modPath = path.resolve(__dirname, '../../../scripts/ci/verify-pr-evidence.mjs');
    validator = await import(pathToFileURL(modPath).href);
  });

  it('passes valid PR body with Part of #<tracker>, checked items, and negative proof', () => {
    const goodBody = [
      '## Summary',
      'Part of #20 (R39-F04)',
      '## Acceptance Evidence',
      '| Layer | Path |',
      '## Negative-Case / Before-Fix Proof',
      '- 401 UNAUTHENTICATED and 403 FORBIDDEN verified',
      '## Commands & Results',
      '- Mocha: 100% passing',
      '## Mandatory Checklist',
      '- [x] Verified'
    ].join('\n');
    expect(validator.validatePrBody(goodBody)).to.deep.equal([]);
  });

  it('fails closed on auto-close tracker keywords, unchecked boxes, or missing sections', () => {
    const badBody = '## Summary\nCloses #20\n## Mandatory Checklist\n- [ ] Incomplete';
    const errs = validator.validatePrBody(badBody);
    expect(errs.some(e => e.includes('Forbidden auto-close'))).to.equal(true);
    expect(errs.some(e => e.includes('unchecked'))).to.equal(true);
    expect(errs.some(e => e.includes('Missing required PR template section'))).to.equal(true);
    expect(validator.validatePrBody('')).to.deep.equal(['PR body is empty']);
  });

  it('rejects skipped tests, spoofable headers, FNV-1a/MD5, TODOs, and continue-on-error in diffs', () => {
    const badDiff = [
      '+++ b/api/src/routes/example.js',
      '+const role = req.headers[\'x-actor-roles\'];',
      '+const h = crypto.createHash(\'md5\').update(\'x\').digest(\'hex\');',
      '+// TODO: fix later',
      '+++ b/api/tests/mocha/example.spec.js',
      '+it.skip(\'broken\', () => {});',
      '+++ b/.github/workflows/ci.yml',
      '+    continue-on-error: true'
    ].join('\n');
    const errs = validator.validateDiff(badDiff);
    expect(errs).to.have.lengthOf(5);
  });

  it('rejects inconsistent, partial and malformed counters', () => {
    for (const stats of [
      { tests: 1 }, { tests: 'NaN', failures: 0, pending: 0 }, { tests: 1, failures: -1, pending: 0 },
      { tests: 2, failures: 0, pending: 0, passes: 1 }
    ]) {
      expect(validator.validateTestReport({ stats })).not.to.be.empty;
    }
  });

  it('accepts clean diffs and valid JSON test reports, rejecting empty/failed/skipped reports', () => {
    const cleanDiff = '+++ b/api/src/routes/safe.js\n+const ok = true;\n';
    expect(validator.validateDiff(cleanDiff)).to.deep.equal([]);

    expect(validator.validateTestReport({ stats: { tests: 12, failures: 0, pending: 0 } })).to.deep.equal([]);
    expect(validator.validateTestReport({ stats: { tests: 0, failures: 0, pending: 0 } })).to.have.lengthOf(1);
    expect(validator.validateTestReport({ stats: { tests: 5, failures: 1, pending: 2 } })).to.have.lengthOf(2);
    expect(validator.validateTestReport(null)).to.have.lengthOf(1);
  });
});
