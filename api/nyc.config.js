'use strict';

module.exports = {
  cwd: 'api',
  // Load the third-party ESM parser with Node's loader before NYC installs its CommonJS hook.
  // Keep the CHT privacy service and all other application code under coverage.
  require: ['sanitize-html'],
  include: [
    'src/**/*.js'
  ],
  reporter: 'text-summary',
  checkCoverage: true,
  branches: 90,
  lines: 95,
  functions: 94,
  statements: 95
};
