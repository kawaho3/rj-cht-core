const { readFile } = require('node:fs/promises');
const { isDeepStrictEqual } = require('node:util');
const { approve, digest, check } = require('./builder');

const connect = ({ CHT_INSTANCE, CHT_USER, CHT_PASSWORD }) => {
  check(CHT_INSTANCE && CHT_USER && CHT_PASSWORD, 'Set CHT_INSTANCE, CHT_USER and CHT_PASSWORD in the terminal.');
  const target = new URL(CHT_INSTANCE);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname);
  check(target.origin + '/' === target.href &&
    (target.protocol === 'https:' || (local && target.protocol === 'http:')),
  'Use an HTTPS instance origin without credentials, path or query. HTTP is limited to localhost.');
  const auth = Buffer.from(`${CHT_USER}:${CHT_PASSWORD}`).toString('base64');
  const request = async (method, path, data) => {
    const xml = typeof data === 'string';
    const response = await fetch(target.origin + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(30000),
      body: xml ? data : JSON.stringify(data),
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': xml ? 'application/xml' : 'application/json' },
    });
    if (response.status === 404 && method === 'GET' && path.startsWith('/medic/form:')) {
      return null;
    }
    if (!response.ok) {
      const error = new Error(`${method} ${path} failed (HTTP ${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return response.json();
  };
  return { request, origin: target.origin };
};

const usesForm = (alerts, id) => Object.hasOwn(alerts, id) ||
  Object.values(alerts).some(alert => alert?.form === id);

const planInstall = async (bundle, { request, origin }) => {
  const reviewed = approve(bundle);
  check(isDeepStrictEqual(bundle, reviewed), 'The export was changed. Generate a new reviewed export.');
  const { id, xform, settings, fingerprint } = reviewed;
  const { userCtx } = await request('GET', '/_session');
  check(typeof userCtx?.name === 'string' && userCtx.name.trim() &&
    Array.isArray(userCtx.roles) && userCtx.roles.includes('_admin'),
  'A named CHT server administrator must review this installation.');
  const result = await request('POST', '/api/v1/forms/validate', xform);
  check(result.ok === true, 'This instance rejected the XForm.');
  const path = `/medic/form:${id}`;
  check(await request('GET', path) === null, 'That form already exists. Choose a new name.');
  const doc = await request('GET', '/medic/settings');
  check(doc._id === 'settings' && doc._rev && doc.settings?.constructor === Object, 'Missing instance settings.');
  const { transitions = {}, alerts = {} } = doc.settings;
  check(transitions?.constructor === Object && alerts?.constructor === Object,
    'This instance uses an unsupported settings format. Review it manually.');
  check(!usesForm(alerts, id), 'An alert already uses that name or form.');
  check(transitions.conditional_alerts === undefined || typeof transitions.conditional_alerts === 'boolean',
    'Review the existing conditional alert transition configuration manually.');
  check(!Object.keys(alerts).length || transitions.conditional_alerts === true,
    'Enabling this transition would activate existing alerts. Review those rules first.');
  const token = digest(JSON.stringify([origin, userCtx.name, doc._rev, fingerprint]));
  const merged = {
    ...doc,
    settings: {
      ...doc.settings,
      transitions: { ...transitions, ...settings.transitions },
      alerts: { ...alerts, ...settings.alerts },
    },
  };
  return { token, path, merged };
};

const install = async (bundle, client, approval) => {
  const { token, path, merged } = await planInstall(bundle, client);
  if (!approval) {
    return { target: client.origin, revision: merged._rev, ...bundle, approval: token };
  }
  check(approval === token, 'Approval does not match the instance, settings revision or export. Review again.');
  const { request } = client;
  const { id, properties, xform } = bundle;
  const form = await request('PUT', path, {
    _id: `form:${id}`, type: 'form', internalId: id, ...properties,
    xmlVersion: { time: Date.now(), sha256: digest(xform) },
    _attachments: { xml: { content_type: 'application/xml', data: Buffer.from(xform).toString('base64') } },
  });
  check(form.ok && form.rev, 'Form write could not be confirmed. Inspect the target before retrying.');
  try {
    // CouchDB rejects the reviewed _rev if settings changed between review and the write.
    const saved = await request('PUT', '/medic/settings', merged);
    check(saved.ok, 'Settings write could not be confirmed.');
  } catch (error) {
    // Only a revision conflict confirms the settings write was rejected. A timeout may still commit.
    if (error.status !== 409) {
      throw new Error(`Check ${path} and settings manually. ${error.message}`);
    }
    let current;
    try {
      current = await request('GET', '/medic/settings');
    } catch {
      throw new Error(`Unable to confirm settings. Check ${path} manually. ${error.message}`);
    }
    const { alerts = {} } = current?.settings || {};
    if (current?._id !== 'settings' || !current._rev || current.settings?.constructor !== Object ||
        alerts?.constructor !== Object || usesForm(alerts, id)) {
      throw new Error(`Check ${path} and settings manually. ${error.message}`);
    }
    const removed = await Promise.resolve()
      .then(() => request('DELETE', `${path}?rev=${encodeURIComponent(form.rev)}`))
      .catch(() => null);
    throw new Error(`${error.message} ${removed?.ok ? 'New form rolled back.' : 'Check the new form manually.'}`);
  }
  return { installed: id, target: client.origin };
};

const run = async (file, flag, token, ...extra) => {
  check(file && !extra.length && (!flag || (flag === '--approve' && token)),
    'Use install reviewed.json [--approve <digest>].');
  const bundle = JSON.parse(await readFile(file, 'utf8'));
  const result = await install(bundle, connect(process.env), token);
  console.log(JSON.stringify(result, null, 2));
  if (!token) {
    console.log('Dry run. Review the target, XForm and alert above. To install, repeat with --approve and the digest.');
  }
};

module.exports = { run, install, connect };
