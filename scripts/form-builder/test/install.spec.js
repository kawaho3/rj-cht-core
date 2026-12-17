const assert = require('node:assert/strict');
const { approve, build } = require('../builder');
const { install, connect } = require('../install');

const draft = 'Make a Survey form.\nRecord Calls as an integer.\n' +
  'If Calls is equal to 1, send "Thanks" to the reporter.';
const bundle = approve({ ...build(draft), reviewed: true });

const fixture = () => {
  const current = {
    _id: 'settings', _rev: '1-original',
    settings: { transitions: { other: true, conditional_alerts: true }, alerts: { prior: { form: 'old' } } },
  };
  const writes = [];
  const client = {
    origin: 'https://example.org',
    roles: ['_admin'],
    valid: true,
    current,
    writes,
    request: (method, path, body) => {
      if (method === 'GET') {
        if (path === '/_session') {
          return { userCtx: { name: 'admin', roles: client.roles } };
        }
        return path === '/medic/settings' ? current : client.existing || null;
      }
      if (method === 'POST') {
        assert.equal(path, '/api/v1/forms/validate');
        assert.equal(body, bundle.xform);
        return { ok: client.valid };
      }
      writes.push({ method, path, body });
      if (path === '/medic/settings' && client.conflict) {
        throw Object.assign(new Error('Conflict'), { status: 409 });
      }
      return { ok: true, rev: '1-form' };
    },
  };
  return client;
};

describe('Form studio installation', () => {
  it('does a read-only review, then adds the reviewed form and preserves unrelated settings', async () => {
    const client = fixture();
    const review = await install(bundle, client);
    assert.equal(client.writes.length, 0);
    const result = await install(bundle, client, review.approval);
    assert.equal(result.installed, 'rj_survey');
    const [form, settings] = client.writes;
    assert.equal(form.path, '/medic/form:rj_survey');
    assert.equal(Buffer.from(form.body._attachments.xml.data, 'base64').toString(), bundle.xform);
    assert.equal(settings.body._rev, '1-original');
    assert.deepEqual(settings.body.settings.transitions, client.current.settings.transitions);
    assert.deepEqual(settings.body.settings.alerts, { prior: { form: 'old' }, ...bundle.settings.alerts });
  });

  it('fails closed on tampered exports, changed instances, stale revisions and missing review', async () => {
    const client = fixture();
    const { approval } = await install(bundle, client);
    await assert.rejects(install({ ...bundle, reviewed: false }, client, approval));
    await assert.rejects(install({ ...bundle, xform: '<bad/>' }, client, approval));
    await assert.rejects(install({ ...bundle, settings: {} }, client, approval));
    await assert.rejects(install(bundle, { ...client, origin: 'https://other.example' }, approval));
    client.current._rev = '2-different';
    await assert.rejects(install(bundle, client, approval));
    assert.equal(client.writes.length, 0);
  });

  it('refuses non-admin users, failed form validation, collisions and dormant rules', async () => {
    const client = fixture();
    const { approval } = await install(bundle, client);
    client.roles = [];
    await assert.rejects(install(bundle, client, approval), /administrator/);
    client.roles = ['_admin'];
    client.valid = false;
    await assert.rejects(install(bundle, client, approval), /rejected/);
    client.valid = true;
    client.existing = {};
    await assert.rejects(install(bundle, client, approval), /already exists/);
    client.existing = null;
    client.current.settings.alerts.rj_survey = {};
    await assert.rejects(install(bundle, client, approval), /already uses/);
    delete client.current.settings.alerts.rj_survey;
    client.current.settings.transitions.conditional_alerts = false;
    await assert.rejects(install(bundle, client, approval), /activate existing/);
    client.current.settings.transitions.conditional_alerts = { disable: true };
    await assert.rejects(install(bundle, client, approval), /transition configuration/);
    assert.equal(client.writes.length, 0);
  });

  it('rolls back only the new form revision if the settings write conflicts', async () => {
    const client = fixture();
    client.conflict = true;
    const { approval } = await install(bundle, client);
    await assert.rejects(install(bundle, client, approval), /rolled back/);
    assert.equal(client.writes[2].method, 'DELETE');
    assert.equal(client.writes[2].path, '/medic/form:rj_survey?rev=1-form');
  });

  it('requires a named administrator and binds review to that administrator', async () => {
    const client = fixture();
    const { approval } = await install(bundle, client);
    const request = client.request;
    for (const userCtx of [
      { roles: ['_admin'] }, { name: 'admin', roles: 'not_admin' }, { name: 'other', roles: ['_admin'] },
    ]) {
      client.request = (method, path, body) => path === '/_session' ? { userCtx } : request(method, path, body);
      await assert.rejects(install(bundle, client, approval), /administrator|Approval/);
      if (userCtx.name !== 'other') {
        await assert.rejects(install(bundle, client), /administrator/);
      }
      assert.equal(client.writes.length, 0);
    }
  });

  it('preserves the form if a concurrent writer references it or the settings write was not confirmed', async () => {
    for (const [status, alerts] of [
      [409, { [bundle.id]: bundle.settings.alerts[bundle.id] }],
      [409, { other: { form: bundle.id } }],
      [409, null],
      [503, {}],
      [undefined, {}],
    ]) {
      const client = fixture();
      const { approval } = await install(bundle, client);
      const request = client.request;
      client.request = (method, path, body) => {
        if (method === 'PUT' && path === '/medic/settings') {
          client.current.settings.alerts = alerts;
          throw Object.assign(new Error('Write failed'), { status });
        }
        return request(method, path, body);
      };
      await assert.rejects(install(bundle, client, approval), /manually/);
      assert.deepEqual(client.writes.map(write => write.method), ['PUT']);
    }
  });

  it('requires an authenticated instance origin and protects non-local credentials', () => {
    for (const url of ['http://example.org', 'https://name:secret@example.org', 'https://example.org/path']) {
      assert.throws(() => connect({ CHT_INSTANCE: url, CHT_USER: 'admin', CHT_PASSWORD: 'test' }));
    }
    assert.throws(() => connect({}));
  });
});
