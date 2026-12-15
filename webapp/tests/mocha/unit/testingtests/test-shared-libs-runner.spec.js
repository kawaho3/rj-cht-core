const { expect } = require('chai');
const { spawnSync } = require('child_process');
const fs = require('fs-extra');
const path = require('path');
const os = require('os');

describe('test-shared-libs.sh runner validation', function() {
  // A case can start two real npm processes. Bound the child first so a stalled runner fails explicitly.
  this.timeout(10000);

  const scriptPath = path.resolve(__dirname, '../../../../../scripts/ci/test-shared-libs.sh');
  let mockLibsDir;

  beforeEach(async () => {
    // Use os.tmpdir() to avoid leaving mock dirs in the working tree if a test crashes
    mockLibsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'test-shared-libs-'));
  });

  afterEach(async () => {
    await fs.remove(mockLibsDir);
  });

  const createMockLib = async (name, testScript) => {
    const libPath = path.join(mockLibsDir, name);
    await fs.ensureDir(libPath);
    await fs.writeJson(path.join(libPath, 'package.json'), {
      name: name,
      scripts: {
        test: testScript
      }
    });
  };

  const runScript = (libsDir = mockLibsDir) => {
    const result = spawnSync('bash', [scriptPath], {
      cwd: path.resolve(__dirname, '../../../../../'),
      env: {
        ...process.env,
        LIBS_DIR: libsDir
      },
      encoding: 'utf8',
      timeout: 8000,
    });
    if (result.error) {
      throw result.error;
    }
    return result;
  };

  it('should exit with 0 when all libraries pass', async () => {
    await createMockLib('pass-1', 'exit 0');
    await createMockLib('pass-2', 'exit 0');

    const result = runScript();

    expect(result.status).to.equal(0);
    expect(result.stdout).to.contain('Starting Shared Libs Unit Tests...');
    expect(result.stdout).to.contain('Shared Libs Test Suite Complete');
    expect(result.stdout).to.not.contain('ERROR: The following');
  });

  it('should exit with non-zero when a library fails', async () => {
    await createMockLib('pass-1', 'exit 0');
    await createMockLib('fail-1', 'exit 1');

    const result = runScript();

    expect(result.status).to.equal(1);
    expect(result.stdout).to.contain(`shared-lib 'fail-1' FAILED`);
    expect(result.stderr).to.contain('ERROR: The following 1 shared lib(s) failed');
  });

  it('should report multiple failures and return error code', async () => {
    await createMockLib('fail-1', 'exit 1');
    await createMockLib('fail-2', 'exit 2');

    const result = runScript();

    expect(result.status).to.equal(1);
    expect(result.stderr).to.contain('ERROR: The following 2 shared lib(s) failed');
  });

  it('should skip directories without a test script when a runnable library exists', async () => {
    await createMockLib('runnable', 'exit 0');
    await fs.ensureDir(path.join(mockLibsDir, 'empty-dir'));
    await createMockLib('no-test-script');

    const result = runScript();

    expect(result.status).to.equal(0);
    expect(result.stdout).to.contain('Testing shared-lib: runnable');
    expect(result.stdout).to.not.contain('empty-dir');
    expect(result.stdout).to.not.contain('no-test-script');
  });

  it('should parse realistic Mocha failure output and include test name in summary', async () => {
    // This test exercises the sed+awk parsing pipeline.
    // We write a real shell script file to avoid echo/printf escaping differences
    // between bash and dash (the default sh on Linux). Real newlines in the script
    // file guarantee the awk parser sees the correct Mocha-style structure.
    const libPath = path.join(mockLibsDir, 'mocha-fail');
    await fs.ensureDir(libPath);
    await fs.writeFile(path.join(libPath, 'run-test.sh'), [
      '#!/bin/sh',
      'echo "  1 failing"',
      'echo ""',
      'echo "  1) my suite"',
      'echo "       failing test name:"',
      'echo "     Error: something went wrong"',
      'echo "      at Context.anonymous (test.spec.js:10:5)"',
      'exit 1',
    ].join('\n'), { mode: 0o755 });
    await fs.writeJson(path.join(libPath, 'package.json'), {
      name: 'mocha-fail',
      scripts: { test: 'sh run-test.sh' }
    });

    const result = runScript();

    expect(result.status).to.equal(1);
    // Test names go to stdout. The failure headline goes to stderr.
    expect(result.stdout).to.contain('failing test name');
  });

  it('should fail when every directory is skipped', async () => {
    await fs.ensureDir(path.join(mockLibsDir, 'empty-dir'));
    await createMockLib('no-test-script');

    const result = runScript();

    expect(result.status).to.equal(1);
    expect(result.stderr).to.contain(`No shared-library test suites found under ${mockLibsDir}`);
    expect(result.stdout).to.not.contain('Testing shared-lib:');
  });

  it('should fail when LIBS_DIR does not exist', () => {
    const missing = path.join(mockLibsDir, 'missing');
    const result = runScript(missing);

    expect(result.status).to.equal(1);
    expect(result.stderr).to.contain(`No shared-library test suites found under ${missing}`);
  });
});
