'use strict';

const { expect } = require('chai');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { registerProdRoutes } = require('../../src/routes/prod/register-prod-routes');

describe('registerProdRoutes zero-collision auto-loader', () => {
  it('returns empty array when routesDir does not exist', () => {
    const mounted = registerProdRoutes({ use: () => {} }, { routesDir: '/nonexistent/dir/pr80' });
    expect(mounted).to.deep.equal([]);
  });

  it('mounts primary /api/v2/prod/<slug> and alias paths while skipping helpers', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr80-routes-'));
    fs.writeFileSync(path.join(tmpDir, 'create-feature-router.js'), 'module.exports = {};');
    fs.writeFileSync(
      path.join(tmpDir, 'sample-feature.js'),
      [
        'const router = (req, res, next) => next();',
        'module.exports = { createRouter: () => router, ALIAS_PATHS: ["/api/v2/sample-alias"] };',
      ].join('\n')
    );
    const calls = [];
    const fakeApp = { use: (mountPath, handler) => calls.push({ mountPath, handler }) };
    const mounted = registerProdRoutes(fakeApp, { routesDir: tmpDir });
    expect(mounted).to.deep.equal(['/api/v2/prod/sample-feature', '/api/v2/sample-alias']);
    expect(calls).to.have.lengthOf(2);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
