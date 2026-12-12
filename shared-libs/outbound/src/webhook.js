const { randomBytes } = require('node:crypto');
const secureSettings = require('@medic/settings');
const objectPath = require('object-path');

const isWebhook = config => config?.destination?.type === 'webhook';
const isIdentifier = value => typeof value === 'string' && /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/.test(value) &&
  !['__proto__', 'prototype', 'constructor'].includes(value);

const isSource = source => {
  if (['doc._id', 'doc.form', 'doc.reported_date'].includes(source)) {
    return true;
  }
  return typeof source === 'string' && source.startsWith('doc.fields.') &&
    source.slice('doc.fields.'.length).split('.').every(isIdentifier);
};

const validUrl = value => {
  if (typeof value !== 'string' || !value.startsWith('https://') || /[\s?#\\]/.test(value)) {
    return false;
  }
  try {
    const url = new URL(value);
    return !url.username && !url.password && !!url.hostname;
  } catch {
    return false;
  }
};

const isValid = (name, config) => {
  const { destination, form, mapping } = config;
  return isIdentifier(name) && typeof form === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(form) &&
    validUrl(destination?.url) && Object.keys(destination).every(key => ['url', 'type'].includes(key)) &&
    mapping && typeof mapping === 'object' && !Array.isArray(mapping) && Object.keys(mapping).length > 0 &&
    Object.entries(mapping).every(([field, source]) => isIdentifier(field) && isSource(source));
};

const matches = (config, doc) => !!config.form && doc.type === 'data_record' && doc.form === config.form &&
  !doc._deleted && !doc.errors?.length;

const map = (doc, config, name) => {
  if (!isValid(name, config) || !matches(config, doc)) {
    throw new Error('Invalid webhook configuration or report');
  }

  // Only explicitly selected scalar values may cross the boundary. A form update
  // must never silently turn one exported field into an entire group of answers.
  const payload = {};
  for (const [field, source] of Object.entries(config.mapping)) {
    const value = objectPath.get({ doc }, source);
    if (!['boolean', 'string', 'number'].includes(typeof value)) {
      throw new Error('A required webhook field is missing or is not a scalar');
    }
    payload[field] = value;
  }
  return payload;
};

const getToken = async name => {
  try {
    const token = await secureSettings.getCredentials('webhook-' + name);
    if (typeof token === 'string' && /^[A-Za-z0-9._~+/-]+=*$/.test(token)) {
      return token;
    }
  } catch {
    // Vault failures can contain internal request details.
  }
  throw new Error('Webhook bearer credential unavailable');
};

// Keep the administrator-approved destination and field selection outside editable app settings.
// The bearer credential may be rotated independently without changing its approved use.
const binding = config => JSON.stringify([
  config.destination.url, config.form, Object.keys(config.mapping).sort().map(key => [key, config.mapping[key]])
]);

// Older definitions have a single approval per name. A new request must never overwrite
// that approval or another writer's candidate before the settings revision is committed.
const approvalKey = (name, id) => {
  const key = 'outbound-webhook-binding-' + name;
  if (id === undefined) {
    return key;
  }
  if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id)) {
    throw new Error('Invalid webhook approval ID');
  }
  return key + '.' + id;
};

const approve = async (name, config) => {
  const approvalId = randomBytes(16).toString('hex');
  try {
    const receipt = await secureSettings.setCredentials(approvalKey(name, approvalId), binding(config));
    return { approvalId, receipt };
  } catch {
    throw new Error('Unable to store webhook approval');
  }
};

const post = async (name, config, payload, timeout) => {
  const url = config.destination.url;
  const expected = binding(config);
  const key = approvalKey(name, config.approval_id);
  let approved;
  try {
    approved = await secureSettings.getCredentials(key);
  } catch {
    throw new Error('Webhook approval unavailable');
  }
  if (approved !== expected) {
    throw new Error('Webhook destination or mapping is not approved');
  }
  const token = await getToken(name);
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeout),
      redirect: 'error'
    });
  } catch {
    // Keep transport errors, which can contain credentials and payloads, out of the retry log.
    throw new Error('Webhook request failed');
  }
  // A successful receiver may return no content. Never parse or log the response body.
  await response.body?.cancel().catch(() => {});
  if (!response.ok) {
    throw new Error('Webhook returned HTTP ' + response.status);
  }
};

const hasCredential = name => getToken(name).then(() => true, () => false);

module.exports = { isWebhook, isValid, matches, map, post, hasCredential, approve };
