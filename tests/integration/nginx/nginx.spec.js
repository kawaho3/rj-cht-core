const { expect } = require('chai');
const utils = require('@utils');
const { HTTP_BASE_URL } = require('@constants');

const requestHttp = (path, json) => utils.request({
  uri: `${HTTP_BASE_URL}${path}`,
  json,
  redirect: 'manual',
  resolveWithFullResponse: true,
});

describe('HTTP request should redirect to HTTPS', () => {
  it('should return a 301 status code and redirect to HTTPS @docker', async () => {
    const [jsonResponse, htmlResponse] = await Promise.all([
      requestHttp('/', true),
      requestHttp('/', false),
    ]);

    expect(jsonResponse.status).to.be.equal(301);
    expect(htmlResponse.status).to.be.equal(301);
    expect(jsonResponse.body.error).to.be.equal('301 Moved Permanently');
    expect(htmlResponse.body).to.contain('<title>301 Moved Permanently</title>');
  });
});

describe('HTTP acme-challenge should not redirect', () => {
  it('should return a 404 status code and not redirect @docker', async () => {
    const [jsonResponse, htmlResponse] = await Promise.all([
      requestHttp('/.well-known/acme-challenge/', true),
      requestHttp('/.well-known/acme-challenge/', false),
    ]);

    expect(jsonResponse.status).to.be.equal(404);
    expect(htmlResponse.status).to.be.equal(404);
    expect(jsonResponse.body.error).to.be.equal('404 Not Found');
    expect(htmlResponse.body).to.contain('<title>404 Not Found</title>');
  });
});

