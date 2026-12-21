#!/usr/bin/env node
import fs from 'node:fs';

const MASTER_TRACKERS = new Set(['1', '20', '21', '28', '34', '124']);

export const validatePrBody = (bodyText) => {
  const errors = [];
  if (!bodyText || !bodyText.trim()) {
    return ['PR body is empty'];
  }

  const requiredSections = [
    '## Summary',
    '## Acceptance Evidence',
    '## Negative-Case / Before-Fix Proof',
    '## Commands & Results',
    '## Mandatory Checklist'
  ];
  for (const section of requiredSections) {
    if (!bodyText.includes(section)) {
      errors.push(`Missing required PR template section: ${section}`);
    }
  }

  const autoCloseRegex = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/gi;
  let match;
  while ((match = autoCloseRegex.exec(bodyText)) !== null) {
    if (MASTER_TRACKERS.has(match[1])) {
      errors.push(`Forbidden auto-close keyword on master tracker #${match[1]}: "${match[0]}"`);
    }
  }

  if (/^- \[ \]/m.test(bodyText)) {
    errors.push('PR checklist contains unchecked item(s) ("- [ ]")');
  }

  if (!/(?:401|403|400|409|429|negative|before-fix)/i.test(bodyText)) {
    errors.push('Missing negative-case or before-fix proof');
  }

  return errors;
};

export const validateDiff = (diffText) => {
  const errors = [];
  if (!diffText) {
    return errors;
  }

  let currentFile = '';
  const lines = diffText.split('\n');
  for (const line of lines) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice(6).trim();
      continue;
    }
    if (!line.startsWith('+') || line.startsWith('+++')) {
      continue;
    }
    const added = line.slice(1);
    const isValidatorOrTest = currentFile.includes('verify-pr-evidence') ||
      currentFile.includes('docs/engineering/') ||
      currentFile.includes('pull_request_template.md') ||
      currentFile.includes('AGENTS.md') ||
      currentFile.includes('CONTRIBUTING.md') ||
      currentFile.includes('ci/standing-guide-issue.md');
    if (isValidatorOrTest) {
      continue;
    }

    if (/\b(?:it|test|describe)\.(?:skip|only)\s*\(/.test(added)) {
      errors.push(`${currentFile}: forbidden skipped/focused test call: ${added.trim()}`);
    }
    if (/continue-on-error\s*:\s*true/i.test(added) && currentFile.startsWith('.github/workflows/')) {
      errors.push(`${currentFile}: forbidden continue-on-error: true in workflow`);
    }
    if (/\b(?:TODO|FIXME)\b/.test(added) && /\.(?:[cm]?[jt]s|tsx?)$/.test(currentFile)) {
      errors.push(`${currentFile}: unresolved TODO/FIXME in added source line`);
    }

    const isApiRoute = currentFile.startsWith('api/src/routes/') || currentFile.startsWith('api/src/controllers/');
    if (isApiRoute && /headers\[['"]x-(?:actor-roles|actor-permissions|actor-id|tenant-id)['"]\]/i.test(added)) {
      errors.push(`${currentFile}: spoofable raw identity/role header read in API handler`);
    }

    if (/(?:fnv1a|2166136261|createHash\(['"]md5['"]\))/i.test(added) && /\.(?:[cm]?[jt]s|tsx?)$/.test(currentFile)) {
      errors.push(`${currentFile}: non-cryptographic placeholder hash (FNV-1a/MD5) forbidden`);
    }
  }
  return errors;
};

export const validateTestReport = (reportObj) => {
  const errors = [];
  if (!reportObj || typeof reportObj !== 'object') {
    return ['Test report JSON is missing or invalid'];
  }
  const stats = reportObj.stats || reportObj;
  const total = stats.tests ?? stats.numTotalTests;
  const failures = stats.failures ?? stats.numFailedTests;
  const pending = stats.pending ?? stats.numPendingTests ?? stats.skipped;
  if (![total, failures, pending].every(n => Number.isSafeInteger(n) && n >= 0)) {
    return ['Test report must contain nonnegative integer test, failure and pending counts'];
  }
  if (stats.passes !== undefined && stats.passes + failures + pending !== total) {
    errors.push('Inconsistent test report totals');
  }

  if (total <= 0) {
    errors.push('Test report contains 0 tests');
  }
  if (failures > 0) {
    errors.push(`Test report contains ${failures} failing test(s)`);
  }
  if (pending > 0) {
    errors.push(`Test report contains ${pending} skipped/pending test(s)`);
  }
  return errors;
};

const parseArgs = (argv) => {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--pr-body' && argv[i + 1]) {
      opts.prBody = argv[++i];
    } else if (argv[i] === '--diff' && argv[i + 1]) {
      opts.diff = argv[++i];
    } else if (argv[i] === '--test-report' && argv[i + 1]) {
      opts.testReport = argv[++i];
    }
  }
  return opts;
};

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const opts = parseArgs(process.argv.slice(2));
  const errors = [];
  if (!opts.prBody && !opts.diff && !opts.testReport) {
    process.stderr.write('Usage: verify-pr-evidence.mjs [--pr-body <file>] [--diff <file>] [--test-report <file>]\n');
    process.exit(1);
  }
  if (opts.prBody) {
    errors.push(...validatePrBody(fs.readFileSync(opts.prBody, 'utf8')));
  }
  if (opts.diff) {
    errors.push(...validateDiff(fs.readFileSync(opts.diff, 'utf8')));
  }
  if (opts.testReport) {
    const parsed = JSON.parse(fs.readFileSync(opts.testReport, 'utf8'));
    errors.push(...validateTestReport(parsed));
  }
  if (errors.length > 0) {
    process.stderr.write('PR EVIDENCE GATE FAILED:\n- ' + errors.join('\n- ') + '\n');
    process.exit(1);
  }
  process.stdout.write('PR EVIDENCE GATE PASSED\n');
}
