const { expect } = require('chai');
const { once } = require('node:events');
const express = require('express');
const cors = require('../../../src/middleware/development-cors');

describe('Local development CORS', () => {
  let server;
  let url;

  before(async () => {
    server = express().use(cors).get('/', (req, res) => res.sendStatus(204)).listen(0, '127.0.0.1');
    await once(server, 'listening');
    url = 'http://127.0.0.1:' + server.address().port + '/';
  });
  after(() => new Promise(resolve => server.close(resolve)));

  it('permits only exact local development origins and varies cache entries by origin', async () => {
    for (const origin of ['http://localhost:8080', 'http://127.0.0.1:4200', 'https://[::1]:8443']) {
      const { status, headers } = await fetch(url, { headers: { origin } });
      expect(status).to.equal(204);
      expect(headers.get('vary')).to.equal('Origin');
      expect(headers.get('access-control-allow-origin')).to.equal(origin);
      expect(headers.get('access-control-allow-credentials')).to.equal('true');
    }
  });

  it('does not reflect arbitrary origins or fall back to the Host header', async () => {
    for (const origin of ['', 'null', 'https://untrusted.example', 'http://localhost.evil.example:8080',
      'http://localhost:8080@evil.example', 'http://127.0.0.1:9000']) {
      const { status, headers } = await fetch(url, { headers: origin ? { origin } : {} });
      expect(status).to.equal(204);
      expect(headers.get('vary')).to.equal('Origin');
      expect(headers.has('access-control-allow-origin')).to.equal(false);
      expect(headers.has('access-control-allow-credentials')).to.equal(false);
    }
  });
});
