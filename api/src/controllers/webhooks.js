const { DOC_IDS } = require('@medic/constants');
const webhook = require('@medic/outbound/src/webhook');
const auth = require('../auth');
const db = require('../db');
const serverUtils = require('../server-utils');

const enabled = settings => {
  const transition = settings.transitions?.mark_for_outbound;
  return !!transition && !transition.disable;
};

const adminOnly = handler => async (req, res) => {
  try {
    await auth.assertDbAdmin(req);
    const doc = await db.medic.get(DOC_IDS.SETTINGS);
    await handler(req, res, doc);
  } catch (err) {
    serverUtils.error(err, req, res, true);
  }
};

// Only expose destination definitions and aggregate status. Never return complete
// settings, record identifiers, vault contents or provider responses.
const list = async (req, res, { settings }) => {
  const entries = Object.entries(settings.outbound || {}).filter(([, config]) => webhook.isWebhook(config));
  const results = new Map();
  if (entries.length) {
    const { rows } = await db.sentinel.query('sentinel/outbound_delivery_status', { group: true });
    for (const { key: [name, state], value } of rows) {
      results.set(name + ':' + state, value);
    }
  }
  const destinations = entries.map(([name, config]) => {
    const delivered = results.get(name + ':delivered');
    const queued = results.get(name + ':queued');
    const definition = webhook.isValid(name, config) ?
      { form: config.form, url: config.destination.url, mapping: config.mapping } : { invalid: true };
    return {
      name,
      ...definition,
      delivered: delivered?.count || 0,
      lastDelivery: delivered?.max || null,
      queued: queued?.count || 0,
    };
  });
  res.json({ enabled: enabled(settings), destinations });
};

const create = async (req, res, doc) => {
  const { name, url, form, mapping, enableOutbound } = req.body || {};
  const config = { form, mapping, destination: { type: 'webhook', url } };
  const allowed = ['name', 'url', 'form', 'mapping', 'enableOutbound'];
  if (!webhook.isValid(name, config) || Object.keys(req.body).some(key => !allowed.includes(key))) {
    return serverUtils.error({ code: 400, reason: 'Invalid webhook destination or mapping' }, req, res);
  }
  const settings = doc.settings;
  settings.outbound = settings.outbound || {};
  if (Object.hasOwn(settings.outbound, name)) {
    return serverUtils.error({ code: 409, reason: 'Destination already exists' }, req, res);
  }
  if (!enabled(settings) && enableOutbound !== true) {
    return serverUtils.error({ code: 409, reason: 'Confirm enabling outbound delivery first' }, req, res);
  }
  if (!await webhook.hasCredential(name)) {
    return serverUtils.error({ code: 400, reason: 'Configure the webhook bearer credential first' }, req, res);
  }
  // No delivery is possible until this exact URL, form and field set are approved in the vault.
  await webhook.approve(name, config);
  if (!enabled(settings)) {
    settings.transitions = settings.transitions || {};
    settings.transitions.mark_for_outbound = true;
  }
  settings.outbound[name] = config;
  // Keep the original revision. A concurrent settings change must fail with a conflict.
  await db.medic.put(doc);
  res.status(201).json({ ok: true });
};

module.exports = { list: adminOnly(list), create: adminOnly(create) };
