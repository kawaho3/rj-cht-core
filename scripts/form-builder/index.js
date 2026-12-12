const express = require('express');
const path = require('node:path');
const { build, approve } = require('./builder');

const createApp = () => {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const host = `127.0.0.1:${req.socket.localPort}`;
    if (req.get('host') !== host || (req.method === 'POST' && req.get('origin') !== `http://${host}`)) {
      return res.sendStatus(403);
    }
    res.set({
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
      'X-Content-Type-Options': 'nosniff',
    });
    next();
  });
  app.use(express.static(path.join(__dirname, 'public')));
  app.use(express.json({ limit: '24kb' }));
  app.post('/preview', (req, res) => res.json(build(req.body?.draft)));
  app.post('/export', (req, res) => {
    const output = approve(req.body || {});
    res.attachment(`${output.id}.json`).json(output);
  });
  app.use((err, req, res, next) => {
    if (res.headersSent) {
      return next(err);
    }
    res.status(400).json({ error: err.type ? 'Invalid JSON or draft too large.' : err.message });
  });
  return app;
};

if (require.main === module) {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'install') {
    require('./install').run(...args).catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    });
  } else if (!command) {
    const server = createApp().listen(0, '127.0.0.1', () => {
      console.log(`Open http://127.0.0.1:${server.address().port} in your browser. Press Ctrl+C to close.`);
    });
  } else {
    throw new Error('Use npm run form-builder or npm run form-builder -- install reviewed.json');
  }
}

module.exports = { createApp };
