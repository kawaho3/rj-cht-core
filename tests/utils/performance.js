const performance = require('node:perf_hooks').performance;
const budget = require('../../scripts/ci/performance-budget');
const path = require('node:path');
const WDIOReporter = require('@wdio/reporter').default;

const formatDuration = (ms) => ms && `${Math.round(Number(ms)) / 1000} s`;
let currentSuite;

const performanceMeasuresToMarkdownTable = (measures) => {
  const rows = {};
  let maxDurations = 0;
  measures.forEach(m => {
    if (!rows[m.name]) {
      rows[m.name] = { name: m.name, duration: [] };
    }
    rows[m.name].duration.push(m.duration);
    maxDurations = Math.max(maxDurations, rows[m.name].duration.length);
  });

  const headers = ['Action', ...new Array(maxDurations).fill('Time(s)'), 'Avg(s)'];

  // Prepare all data rows first to calculate column widths
  const dataRows = [];
  for (const key of Object.keys(rows).sort()) {
    const row = rows[key];
    const line = [
      row.name,
      ...new Array(maxDurations).fill('').map((s, i) => formatDuration(row.duration[i]) || s),
      formatDuration(row.duration.reduce((a, b) => a + b, 0) / row.duration.length),
    ];
    dataRows.push(line);
  }

  // Calculate max width for each column
  const columnWidths = headers.map((header, i) => {
    const maxDataWidth = Math.max(...dataRows.map(row => String(row[i]).length));
    return Math.max(header.length, maxDataWidth);
  });

  // Pad cell content to column width
  const padCell = (content, width) => String(content).padEnd(width, ' ');

  const lines = [];
  lines.push(
    `| ${headers.map((h, i) => padCell(h, columnWidths[i])).join(' | ')} |`,
    `| ${columnWidths.map(w => '-'.repeat(w)).join(' | ')} |`
  );

  for (const row of dataRows) {
    lines.push(`| ${row.map((cell, i) => padCell(cell, columnWidths[i])).join(' | ')} |`);
  }

  return lines.join('\n');
};

class PerformanceReporter extends WDIOReporter {
  constructor(options) {
    super(options);
    this.completedSuites = [];
  }

  onSuiteStart(suite) {
    if (!currentSuite) {
      currentSuite = suite;
      suite.entries = [];
    }
  }

  onSuiteEnd(suite) {
    if (currentSuite !== suite) {
      return;
    }

    this.write(performanceMeasuresToMarkdownTable(currentSuite.entries));
    this.write('\n\n');

    this.completedSuites.push(currentSuite.entries);
    currentSuite = undefined;
  }

  onRunnerEnd(runner) {
    // A failed spec is retried in a fresh worker. Keep its diagnostic samples separate.
    budget.saveAttempt(process.env.CHT_PERFORMANCE_DIR, this.completedSuites, runner.failures);
    this.completedSuites = [];
  }
}

module.exports = {
  track: (name) => {
    const entry = {
      name: name,
      start: performance.now()
    };

    currentSuite.entries.push(entry);
  },

  record: (name) => {
    const entry = currentSuite.entries.find(entry => {
      return (!name || entry.name === name) && !entry.end;
    });
    if (!entry) {
      throw new Error(`No telemetry entry found for ${name}`);
    }

    entry.end = performance.now();
    entry.duration = entry.end - entry.start;

    console.log(entry.name, formatDuration(entry.duration));
  },

  PerformanceReporter,
  prepare: () => {
    process.env.CHT_PERFORMANCE_DIR = budget.start(path.resolve(__dirname, '..', 'logs'));
  },
  export: () => {
    const previousEntries = budget.collect(process.env.CHT_PERFORMANCE_DIR);
    console.log(performanceMeasuresToMarkdownTable(previousEntries));

    return previousEntries;
  }
};
