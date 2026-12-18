const { createHmac } = require('node:crypto');
const express = require('express');
const sinon = require('sinon');
const auth = require('../../../src/auth');
const router = require('../../../src/controllers/workspaces');
const workspaces = require('../../../src/services/workspaces');

const secret = 'sandbox'.repeat(8);
const event = { id: 'evt_1', workspace_id: 'north', version: 1, status: 'active', plan: 'team', seats: 2 };
const sign = body => {
  const timestamp = Math.floor(Date.now() / 1000);
  const digest = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return { 'X-Workspace-Signature': `t=${timestamp},v1=${digest}` };
};

describe('Workspace HTTP API', () => {
  let server;
  const request = async (method, path, status, body, headers) => {
    const url = `http://127.0.0.1:${server.address().port}/api/v1/workspaces${path}`;
    const response = await fetch(url, {
      method,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    expect(response.status).to.equal(status);
    expect(response.headers.get('cache-control')).to.equal('no-store');
    return response.json();
  };

  before(done => {
    server = express().use('/api/v1/workspaces', router).listen(0, '127.0.0.1', done);
  });

  beforeEach(() => {
    sinon.stub(process, 'env').value({
      ...process.env,
      WORKSPACES_ENABLED: 'true',
      WORKSPACE_WEBHOOK_SECRET: secret,
    });
    sinon.stub(auth, 'getUserCtx').resolves({ name: 'Alice', roles: [] });
    sinon.stub(workspaces);
  });

  afterEach(() => sinon.restore());
  after(done => server.close(done));

  it('disables both user and webhook routes by default', async () => {
    delete process.env.WORKSPACES_ENABLED;
    await request('GET', '/north', 404);
    await request('POST', '/subscription-events', 404, event, sign(JSON.stringify(event)));
    expect(auth.getUserCtx).not.to.have.been.called;
    expect(workspaces.get).not.to.have.been.called;
    expect(workspaces.applyEvent).not.to.have.been.called;
  });

  it('requires a CHT session even with a supplied username', async () => {
    auth.getUserCtx.rejects({ code: 401 });
    await request('GET', '/north/records/one', 401, undefined, { 'X-Medic-User': 'Alice' });
    expect(workspaces.getRecord).not.to.have.been.called;
  });

  it('omits private details from upstream authentication failures', async () => {
    auth.getUserCtx.rejects({ status: 403, message: 'private', details: { username: 'Alice' } });
    const response = await request('GET', '/north', 403);
    expect(response).to.deep.equal({ code: 403, error: 'Forbidden' });
    expect(workspaces.get).not.to.have.been.called;
  });

  it('keeps unsupported paths out of the CouchDB proxy', async () => {
    const response = await request('GET', '/north/records', 404);
    expect(response).to.deep.equal({ code: 404, error: 'Not Found' });
    expect(workspaces.getRecord).not.to.have.been.called;
  });

  it('rejects provisioning by members and application admins', async () => {
    for (const roles of [[], ['admin'], ['district_admin']]) {
      auth.getUserCtx.resolves({ name: 'Alice', roles });
      await request('POST', '', 403, { id: 'north', owner: 'Alice' });
    }
    expect(workspaces.create).not.to.have.been.called;
  });

  it('allows a CouchDB admin to provision a workspace for an owner', async () => {
    auth.getUserCtx.resolves({ name: 'provisioner', roles: ['_admin'] });
    const input = { id: 'north', owner: 'Alice' };
    const created = {
      ...input,
      members: ['Alice'],
      subscription: { version: 0, status: 'pending', plan: null, seats: 0 },
    };
    workspaces.create.resolves(created);
    expect(await request('POST', '', 201, input)).to.deep.equal(created);
    expect(workspaces.create).to.have.been.calledOnceWithExactly(input);
  });

  it('passes the session identity and the requested member separately', async () => {
    const workspace = { id: 'north', owner: 'Alice', members: ['Alice'] };
    const member = { username: 'Bob+1' };
    const updated = { ...workspace, members: ['Alice', member.username] };
    workspaces.get.resolves(workspace);
    workspaces.addMember.resolves(updated);
    workspaces.removeMember.resolves(workspace);

    expect(await request('GET', '/north', 200)).to.deep.equal(workspace);
    expect(await request('POST', '/north/members', 200, member)).to.deep.equal(updated);
    expect(await request('DELETE', '/north/members/Bob%2B1', 200)).to.deep.equal(workspace);
    expect(workspaces.get).to.have.been.calledOnceWithExactly('north', 'Alice');
    expect(workspaces.addMember).to.have.been.calledOnceWithExactly('north', 'Alice', member);
    expect(workspaces.removeMember).to.have.been.calledOnceWithExactly('north', 'Alice', member.username);
  });

  it('scopes reads and writes to the authenticated user even for CouchDB admins', async () => {
    auth.getUserCtx.resolves({ name: 'provisioner', roles: ['_admin'] });
    const body = { text: 'sample' };
    const record = { id: 'one', ...body };
    const path = '/north/records/one?username=Alice';
    const headers = { 'X-Medic-User': 'Alice' };
    workspaces.putRecord.resolves(record);
    workspaces.getRecord.resolves(record);

    expect(await request('PUT', path, 200, body, headers)).to.deep.equal(record);
    expect(await request('GET', path, 200, undefined, headers)).to.deep.equal(record);
    expect(workspaces.putRecord).to.have.been.calledOnceWithExactly('north', 'provisioner', 'one', body);
    expect(workspaces.getRecord).to.have.been.calledOnceWithExactly('north', 'provisioner', 'one');
  });

  it('rejects invalid JSON and content types without echoing the payload', async () => {
    const path = '/north/records/one';
    const result = await request('PUT', path, 400, '{"text":"private"');
    expect(result).to.deep.equal({ code: 400, error: 'Bad Request' });
    await request('PUT', path, 415, '{}', { 'Content-Type': 'text/plain' });
    expect(workspaces.putRecord).not.to.have.been.called;
  });

  it('preserves failure statuses without leaking tenant or database details', async () => {
    workspaces.getRecord.rejects({ code: 403, message: 'private', details: { owner: 'Alice' } });
    workspaces.addMember.rejects({ code: 409, message: 'private' });
    workspaces.get.rejects(new Error('private'));

    const denied = await request('GET', '/south/records/one', 403);
    expect(denied).to.deep.equal({ code: 403, error: 'Forbidden' });
    const conflict = await request('POST', '/north/members', 409, { username: 'Bob' });
    expect(conflict).to.deep.equal({ code: 409, error: 'Conflict' });
    const unexpected = await request('GET', '/north', 500);
    expect(unexpected).to.deep.equal({ code: 500, error: 'Internal Server Error' });
  });

  describe('subscription events', () => {
    const path = '/subscription-events';
    const body = JSON.stringify(event, null, 2) + '\n';

    it('authenticates exact bytes without a CHT session and returns the application result', async () => {
      workspaces.applyEvent.resolves({ applied: false });
      const result = await request('POST', path, 200, body, sign(body));
      expect(result).to.deep.equal({ applied: false });
      expect(workspaces.applyEvent).to.have.been.calledOnceWithExactly(event);
      expect(auth.getUserCtx).not.to.have.been.called;
    });

    it('rejects unsigned or changed bytes before parsing or applying an event', async () => {
      await request('POST', path, 401, 'invalid JSON');
      await request('POST', path, 401, body.trim(), sign(body));
      await request('POST', path, 400, 'invalid JSON', sign('invalid JSON'));
      expect(workspaces.applyEvent).not.to.have.been.called;
      expect(auth.getUserCtx).not.to.have.been.called;
    });

    it('rejects non-JSON, compressed or oversized input', async () => {
      await request('POST', path, 415, body, { 'Content-Type': 'text/plain' });
      await request('POST', path, 415, body, { 'Content-Encoding': 'gzip' });
      await request('POST', path, 413, body.padEnd(8193));
      expect(workspaces.applyEvent).not.to.have.been.called;
    });

    it('fails closed when the signing key is absent', async () => {
      delete process.env.WORKSPACE_WEBHOOK_SECRET;
      await request('POST', path, 503, body, sign(body));
      expect(workspaces.applyEvent).not.to.have.been.called;
    });
  });
});
