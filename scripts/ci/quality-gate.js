const fs = require('node:fs');

// Keep this list independent of "needs" so accidentally dropping a dependency fails the gate.
const required = {
  standalone: 'Lint, server, browser, infrastructure and API suites',
  build: 'Production build and seven service images',
  'config-tests': 'Default and COVID-19 configurations',
  'test-cht-form': 'Built form integration',
  'tests-k3d': 'Kubernetes integration',
  translations: 'Translations',
  'build-generated-docs': 'Generated documentation',
  tests: 'Docker, replication, browser, mobile, visual and performance suites',
};

const evaluate = jobs => {
  const rows = [];
  const blockers = [];
  for (const key of new Set([...Object.keys(required), ...Object.keys(jobs)])) {
    const result = jobs[key]?.result || 'missing';
    let reason = required[key] || key;
    if (result !== 'success') {
      blockers.push(key);
      if (result === 'skipped' && ['tests', 'tests-k3d'].includes(key) && jobs.build?.result !== 'success') {
        reason = 'Blocked by the production image build.';
      } else if (result === 'cancelled') {
        reason = 'Run interrupted. Check the latest commit and rerun if needed.';
      } else if (result === 'missing') {
        reason = 'Required dependency missing from the workflow.';
      } else if (result === 'skipped') {
        reason = 'Required group did not run. Check job conditions and dependencies.';
      } else {
        reason += '. Inspect the first failed step and its test output.';
      }
    }
    rows.push(`| ${key} | ${result} | ${reason} |`);
  }

  const summary = [
    '## PR quality gate',
    '',
    blockers.length ? `**Blocked** by ${blockers.join(', ')}.` : '**Passed** all required groups.',
    '',
    '| Group | Result | Coverage or next step |',
    '| --- | --- | --- |',
    ...rows,
    '',
    'Visual cases run at their matching viewport. The outgoing SMS sandbox, configured Apdex target,',
    'real payment, speech and delivery providers, and published-release upgrades require separate evidence.',
    'See the regression checklist in [tracker #1](https://github.com/kawaho3/rj-cht-core/issues/1).',
    '',
  ].join('\n');
  return { blockers, summary };
};

if (require.main === module) {
  const { blockers, summary } = evaluate(JSON.parse(process.env.RESULTS));
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  if (blockers.length) {
    console.error(`::error::Required groups did not pass — ${blockers.join(', ')}`);
    process.exitCode = 1;
  }
}

module.exports = { evaluate, required };
