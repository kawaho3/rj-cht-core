const assert = require('node:assert/strict');
const http = require('node:http');
const sinon = require('sinon');
const logger = require('@medic/logger');
const settings = require('@medic/settings');
const outbound = require('../src/outbound');

describe('named outbound webhooks', () => {
  const name = 'visits';
  const url = 'https://receiver.example/reports';
  const config = {
    form: 'visit',
    destination: { type: 'webhook', url },
    mapping: { reference: 'doc._id', attended: 'doc.fields.attended', total: 'doc.fields.group.total' }
  };
  const report = {
    _id: 'report-1',
    type: 'data_record',
    form: 'visit',
    fields: { attended: false, group: { total: 0, private: 'not for export' } }
  };
  const bindingKey = 'outbound-webhook-binding-visits';
  const tokenKey = 'webhook-visits';
  let vault;
  let token;
  let receipt;
  let logs;

  beforeEach(() => {
    vault = sinon.stub(settings, 'getCredentials');
    token = vault.withArgs(tokenKey).resolves('example-test-token');
    vault.withArgs(bindingKey).resolves(JSON.stringify([url, 'visit', Object.entries(config.mapping).sort()]));
    receipt = {};
    logs = ['info', 'debug', 'warn', 'error'].map(level => sinon.stub(logger, level));
  });

  afterEach(() => sinon.restore());

  it('sends only mapped scalars, retries a 503, accepts 204 and skips an identical successful payload', async () => {
    const requests = [];
    const receiver = http.createServer(async (req, res) => {
      let body = '';
      for await (const part of req) {
        body += part;
      }
      requests.push({ method: req.method, auth: req.headers.authorization, path: req.url, body: JSON.parse(body) });
      if (requests.length === 1) {
        res.writeHead(503).end('private receiver response');
      } else {
        res.writeHead(204).end();
      }
    });
    await new Promise(resolve => receiver.listen(0, '127.0.0.1', resolve));
    try {
      // Send real HTTP over loopback only. Production requires a trusted HTTPS destination.
      const transport = global.fetch;
      const fetch = sinon.stub(global, 'fetch').callsFake((endpoint, options) => {
        assert.equal(endpoint, url);
        assert.equal(options.redirect, 'error');
        return transport('http://127.0.0.1:' + receiver.address().port + new URL(endpoint).pathname, options);
      });
      const send = () => outbound.send(config, name, report, receipt);
      await assert.rejects(send(), /HTTP 503/);
      assert.deepEqual(receipt, {});
      assert.equal(await send(), true);
      assert.equal(await send(), false);
      const expected = {
        method: 'POST', auth: 'Bearer example-test-token', path: '/reports',
        body: { reference: 'report-1', attended: false, total: 0 }
      };
      assert.deepEqual(requests, [expected, expected]);
      assert.equal(fetch.callCount, 2);
      assert.deepEqual(vault.args, [[bindingKey], [tokenKey], [bindingKey], [tokenKey]]);
      assert.equal(receipt.completed_tasks.length, 1);
      assert.equal(receipt.completed_tasks[0].name, name);
      assert.doesNotMatch(JSON.stringify(receipt), /example-test-token|attended|private/);
      assert.doesNotMatch(JSON.stringify(logs.map(log => log.args)), /example-test-token|attended|private/);
    } finally {
      await new Promise(resolve => receiver.close(resolve));
    }
  });

  it('rejects unsafe or incomplete definitions and non-scalar selections before accessing credentials', async () => {
    const fetch = sinon.stub(global, 'fetch');
    const changes = [
      { mapping: {} },
      ...['doc', 'doc.fields', 'doc.fields.group', 'doc.fields.missing', 'doc.fields.__proto__', 'doc.contact',
        { expr: 'doc.fields.attended' }].map(source => ({ mapping: { target: source } })),
      { mapping: { constructor: 'doc._id' } },
      { destination: { ...config.destination, token: 'inline' } },
      ...['http://receiver.example', 'https://u:p@receiver.example', url + '?token=value', url + '#fragment']
        .map(endpoint => ({ destination: { ...config.destination, url: endpoint } }))
    ];
    for (const change of changes) {
      await assert.rejects(outbound.send({ ...config, ...change }, name, report, receipt));
    }
    const ineligible = [{ form: 'other' }, { type: 'person' }, { _deleted: true }, { errors: [{ code: 'invalid' }] }];
    for (const change of ineligible) {
      await assert.rejects(outbound.send(config, name, { ...report, ...change }, receipt));
    }
    sinon.assert.notCalled(fetch);
    sinon.assert.notCalled(vault);
  });

  it('checks credential availability without exposing vault errors', async () => {
    assert.equal(await outbound.webhook.hasCredential(name), true);
    token.resolves(null);
    assert.equal(await outbound.webhook.hasCredential(name), false);
    token.resolves('invalid token');
    assert.equal(await outbound.webhook.hasCredential(name), false);
    token.rejects(new Error('private vault details'));
    assert.equal(await outbound.webhook.hasCredential(name), false);
  });

  it('binds the approved URL, form and fields even if settings are edited outside the admin UI', async () => {
    const fetch = sinon.stub(global, 'fetch');
    const save = sinon.stub(settings, 'setCredentials').resolves();
    const { approvalId } = await outbound.webhook.approve(name, config);
    const approvedConfig = { ...config, approval_id: approvalId };
    const key = bindingKey + '.' + approvalId;
    const binding = await vault(bindingKey);
    sinon.assert.calledOnceWithExactly(save, key, binding);
    vault.withArgs(key).resolves(binding);
    for (const change of [
      { destination: { type: 'webhook', url: url + '/other' } },
      { destination: { type: 'webhook', url: 'https://different.example/' } },
      { mapping: { extra: 'doc.fields.group.private' } },
      { form: 'another_visit' },
    ]) {
      const altered = { ...approvedConfig, ...change };
      await assert.rejects(outbound.send(altered, name, { ...report, form: altered.form }, receipt), /not approved/);
    }
    vault.withArgs(key).rejects(new Error('private vault details'));
    await assert.rejects(outbound.send(approvedConfig, name, report, receipt), /approval unavailable/);
    save.rejects(new Error('private vault details'));
    await assert.rejects(outbound.webhook.approve(name, config), /Unable to store webhook approval/);
    sinon.assert.notCalled(token);
    sinon.assert.notCalled(fetch);
    assert.doesNotMatch(JSON.stringify(logs.map(log => log.args)), /private vault details/);
  });

  it('never falls back to a matching legacy approval for an invalid or missing versioned binding', async () => {
    const fetch = sinon.stub(global, 'fetch');
    for (const id of ['', null, '../other', ['a'.repeat(32)]]) {
      const invalid = { ...config, approval_id: id };
      await assert.rejects(outbound.send(invalid, name, report, receipt), /Invalid webhook approval/);
    }
    sinon.assert.notCalled(vault);
    const id = 'b'.repeat(32);
    await assert.rejects(outbound.send({ ...config, approval_id: id }, name, report, receipt), /not approved/);
    sinon.assert.calledOnceWithExactly(vault, bindingKey + '.' + id);
    sinon.assert.notCalled(token);
    sinon.assert.notCalled(fetch);
  });

  it('keeps an existing name-only approval working after bearer token rotation', async () => {
    const fetch = sinon.stub(global, 'fetch').resolves({ ok: true });
    token.resolves('rotated-test-token');
    assert.equal(await outbound.send(config, name, report, receipt), true);
    assert.deepEqual(vault.args, [[bindingKey], [tokenKey]]);
    assert.equal(fetch.firstCall.args[1].headers.Authorization, 'Bearer rotated-test-token');
  });

  it('does not retry a successful response when discarding the response body fails', async () => {
    const cancel = sinon.stub().rejects(new Error('response already closed'));
    sinon.stub(global, 'fetch').resolves({ ok: true, body: { cancel } });
    assert.equal(await outbound.send(config, name, report, receipt), true);
    sinon.assert.calledOnce(cancel);
    assert.equal(receipt.completed_tasks.length, 1);
  });

  it('keeps missing credentials, vault details and transport errors out of the queue and logs', async () => {
    const fetch = sinon.stub(global, 'fetch').rejects(new Error('private network details'));
    token.onFirstCall().resolves(undefined);
    token.onSecondCall().rejects(new Error('private vault details'));
    token.onThirdCall().resolves('token\ninvalid');
    for (let i = 0; i < 3; i++) {
      await assert.rejects(outbound.send(config, name, report, receipt), /credential unavailable/);
    }
    sinon.assert.notCalled(fetch);
    await assert.rejects(outbound.send(config, name, report, receipt), /Webhook request failed/);
    assert.doesNotMatch(JSON.stringify(logs.map(log => log.args)), /private|example-test-token/);
    assert.deepEqual(receipt, {});
  });
});
