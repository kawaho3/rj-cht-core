'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { expect } = require('chai');

const SECRETLINTRC = path.resolve(__dirname, '../../../../../scripts/ci/.secretlintrc.json');
const SECRETLINT = path.resolve(__dirname, '../../../../../node_modules/.bin/secretlint');

const KEYWORDS = ['password', 'passwd', 'pass', 'token', 'secret', 'api_key', 'api-key'];
const SAFE_VALUES = ['***', '[REDACTED]', '****'];

// Batch CLI startup, but keep an independent file and assertion for every example.
const scan = (examples, expectedStatus) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'secretlint-test-'));
  try {
    const files = examples.map(({ line }, i) => {
      const file = path.join(tmpDir, `${i}.log`);
      fs.writeFileSync(file, line + '\n', 'utf8');
      return file;
    });
    const result = spawnSync(SECRETLINT, ['--secretlintrc', SECRETLINTRC, '--format', 'json', ...files], {
      encoding: 'utf8',
      timeout: 8000,
    });
    if (result.error) {
      throw result.error;
    }
    expect(result.status, result.stderr).to.equal(expectedStatus);
    const reports = new Map(JSON.parse(result.stdout).map(report => [report.filePath, report.messages]));
    expect([...reports.keys()]).to.have.members(files);
    examples.forEach((example, i) => {
      example.messages = reports.get(files[i]);
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
};

describe('scripts/ci/.secretlintrc.json', () => {
  const clean = [];
  const flagged = [];
  const check = (title, line, shouldFlag) => {
    const example = { line };
    (shouldFlag ? flagged : clean).push(example);
    it(title, () => {
      if (shouldFlag) {
        expect(example.messages.some(message => message.severity === 'error')).to.be.true;
      } else {
        expect(example.messages).to.deep.equal([]);
      }
    });
  };

  before(function() {
    this.timeout(20000);
    expect(fs.existsSync(SECRETLINT), `secretlint binary not found at ${SECRETLINT}`).to.be.true;
    scan(clean, 0);
    scan(flagged, 1);
  });

  describe('query parameter rule', () => {
    for (const kw of KEYWORDS) {
      check(`flags ?${kw}=realvalue`, `2024-01-01 GET /api?${kw}=realvalue123`, true);
    }
    for (const kw of KEYWORDS) {
      for (const safe of SAFE_VALUES) {
        check(`does not flag ?${kw}=${safe}`, `2024-01-01 GET /api?${kw}=${safe}`, false);
      }
    }
    check('flags ?password=* (single asterisk is not a mask)', '2024-01-01 GET /api?password=*', true);
  });

  describe('JSON key/value rule', () => {
    for (const kw of KEYWORDS) {
      check(`flags {"${kw}":"realvalue"}`, `2024-01-01 INFO: {"${kw}":"realvalue123"}`, true);
    }
    for (const kw of KEYWORDS) {
      for (const safe of SAFE_VALUES) {
        check(`does not flag {"${kw}":"${safe}"}`, `2024-01-01 INFO: {"${kw}":"${safe}"}`, false);
      }
    }
    check('flags {"password":"*"} (single asterisk is not a mask)', '2024-01-01 INFO: {"password":"*"}', true);
  });

  describe('user:pass@host URL rule', () => {
    check(
      'flags http://user:pass@couchdb:5984',
      '2024-01-01 INFO: http://admin:mysecret@couchdb:5984/medic',
      true
    );
    check(
      'flags couchdb://user:pass@localhost (preset basicauth rule misses localhost)',
      '2024-01-01 INFO: couchdb://user:pass@localhost:5984',
      true
    );
    check('does not flag URL without credentials', '2024-01-01 INFO: GET http://localhost:5984/medic', false);
    check('does not flag URL with user but no password', '2024-01-01 INFO: connecting http://admin@host', false);
  });

  describe('Authorization header rule', () => {
    check('flags Authorization: Basic token', '2024-01-01 INFO: Authorization: Basic dXNlcjpwYXNz', true);
    check('flags Authorization: Token abc123', '2024-01-01 INFO: Authorization: Token abc123def', true);
    check(
      'flags Authorization: Bearer *abc (single star is not a mask)',
      '2024-01-01 INFO: Authorization: Bearer *abc-real-token',
      true
    );
    check('does not flag Authorization: Bearer *** (masked)', '2024-01-01 INFO: Authorization: Bearer ***', false);
    check(
      'does not flag Authorization: Bearer **** (4-star mask)',
      '2024-01-01 INFO: Authorization: Bearer ****',
      false
    );
  });

  describe('CouchDB sequence strings', () => {
    const line = '2024-01-01 INFO: seq ' +
      '1-g1AAAABXeJzLYWBgYMpgTmEQTM4vTc5ISXIwNDDUS8lP1kssS0zJzcxL1UvJzEvVT87P10_OyS9NsgCSDPXhKjIUyZEsAJIiD8s';
    check('does not flag a CouchDB sequence string', line, false);
  });
});

