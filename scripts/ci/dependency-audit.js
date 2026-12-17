const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
const locks = files => new Set(files.split('\0').filter(name => /(^|\/)package-lock\.json$/.test(name)));

// npm can exit 1 for both a valid report and an audit transport error.
const findings = report => {
  const totals = report?.metadata?.vulnerabilities;
  if (report?.error || report?.auditReportVersion !== 2 || !report.vulnerabilities ||
      !Number.isInteger(totals?.total) || totals.total !== Object.keys(report.vulnerabilities).length ||
      !(report.metadata.dependencies?.total > 0)) {
    throw new Error('No complete npm audit report. Check registry availability.');
  }
  const risks = new Set();
  for (const [name, item] of Object.entries(report.vulnerabilities)) {
    if (!['critical', 'high'].includes(item.severity)) {
      continue;
    }
    if (!item.via?.length || !item.nodes?.length) {
      throw new Error('Missing advisory details for ' + name);
    }
    for (const advisory of item.via) {
      const id = typeof advisory === 'string' ? advisory : advisory.url || advisory.source;
      for (const node of item.nodes) {
        risks.add([name, id, node, 'high'].join(' '));
        if (item.severity === 'critical') {
          risks.add([name, id, node, 'critical'].join(' '));
        }
      }
    }
  }
  return risks;
};

const audit = ({ lock, manifest }) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'cht-audit-'));
  try {
    // Never run lifecycle scripts or read a candidate's .npmrc.
    fs.writeFileSync(path.join(cwd, 'package-lock.json'), lock);
    fs.writeFileSync(path.join(cwd, 'package.json'), manifest);
    const result = spawnSync('npm', [
      'audit', '--ignore-scripts', '--package-lock-only', '--include=dev', '--json',
      '--registry=https://registry.npmjs.org/', '--fetch-retries=2',
    ], { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 180000 });
    if (result.error || ![0, 1].includes(result.status)) {
      throw result.error || new Error('npm audit failed ' + result.status);
    }
    const report = JSON.parse(result.stdout);
    return { risks: findings(report), counts: report.metadata.vulnerabilities };
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
};

const check = base => {
  if (!/^[0-9a-f]{40}$/.test(base)) {
    throw new Error('Expected a full base SHA');
  }
  const before = locks(git('ls-tree', '-r', '--name-only', '-z', base));
  const current = locks(git('ls-files', '-z'));
  if (!current.has('package-lock.json')) {
    throw new Error('Missing dependency lock');
  }
  const failures = [];
  for (const file of new Set([...current, ...before])) {
    if (!current.has(file)) {
      failures.push('Removed lock ' + file);
      continue;
    }
    const manifest = file.replace(/-lock\.json$/, '.json');
    const candidate = { lock: fs.readFileSync(file, 'utf8'), manifest: fs.readFileSync(manifest, 'utf8') };
    const prior = before.has(file) && {
      lock: git('show', base + ':' + file),
      manifest: git('show', base + ':' + manifest),
    };
    const result = audit(candidate);
    // Identical inputs get exactly the same advisory snapshot.
    let baseline = new Set();
    if (prior) {
      const unchanged = prior.lock === candidate.lock && prior.manifest === candidate.manifest;
      baseline = unchanged ? result.risks : audit(prior).risks;
    }
    const added = [...result.risks].filter(risk => !baseline.has(risk));
    console.log(file, result.counts, 'new high/critical paths', added.length);
    if (added.length) {
      failures.push(file + '\n' + added.join('\n'));
    }
  }
  if (failures.length) {
    throw new Error(failures.join('\n'));
  }
};

if (require.main === module) {
  check(process.argv[2]);
}

module.exports = { findings };
