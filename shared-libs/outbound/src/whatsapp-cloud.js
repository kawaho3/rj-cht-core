const DEFAULT_GRAPH_BASE_URL = 'https://graph.facebook.com';
const DEFAULT_API_VERSION = 'v21.0';
const DEFAULT_LANGUAGE_CODE = 'en_US';
const MIN_PHONE_DIGITS = 7;
const MAX_PHONE_DIGITS = 15;

const isWhatsAppDestination = destination => Boolean(destination && destination.adapter === 'whatsapp-cloud');

const normalizePhoneNumber = phone => {
  if (phone === undefined || phone === null || (typeof phone === 'string' && !phone.trim())) {
    throw new Error('WhatsApp recipient phone number (to) is required');
  }

  const normalized = String(phone).replace(/[\s\-().]/g, '').replace(/^\+/, '');
  if (
    (typeof phone !== 'string' && (!Number.isSafeInteger(phone) || phone <= 0)) ||
    String(phone).trim().startsWith('-') ||
    !/^[1-9]\d*$/.test(normalized) ||
    normalized.length < MIN_PHONE_DIGITS || normalized.length > MAX_PHONE_DIGITS
  ) {
    throw new Error('Invalid WhatsApp recipient phone number. Include the international country code.');
  }

  return normalized;
};

const toTextParameters = values => values.map(value => ({
  type: 'text',
  text: String(value),
}));

const resolveParamValues = (templateConfig, payload, key) => {
  const configured = Object.hasOwn(templateConfig, key);
  const values = configured ? templateConfig[key] : payload[key];
  if (values === undefined) {
    return [];
  }
  if (!Array.isArray(values)) {
    throw new Error(`WhatsApp template ${key} must be an array`);
  }
  return values.map(item => {
    const value = configured && typeof item === 'string' && Object.hasOwn(payload, item) ? payload[item] : item;
    if (!['string', 'number', 'boolean'].includes(typeof value)) {
      throw new Error(`WhatsApp template ${key} requires text values`);
    }
    return value;
  });
};

const buildTemplateComponents = (templateConfig, payload) => {
  const components = [];

  const headerParams = resolveParamValues(templateConfig, payload, 'header_params');
  if (headerParams.length) {
    components.push({
      type: 'header',
      parameters: toTextParameters(headerParams),
    });
  }

  const bodyParams = resolveParamValues(templateConfig, payload, 'body_params');
  if (bodyParams.length) {
    components.push({
      type: 'body',
      parameters: toTextParameters(bodyParams),
    });
  }

  const buttonParams = resolveParamValues(templateConfig, payload, 'button_params');
  if (buttonParams.length) {
    if (templateConfig.button_sub_type && templateConfig.button_sub_type !== 'url') {
      throw new Error('WhatsApp template button parameters support URL buttons');
    }
    buttonParams.forEach((value, index) => {
      components.push({
        type: 'button',
        sub_type: 'url',
        index: String(index),
        parameters: [{ type: 'text', text: String(value) }],
      });
    });
  }

  return components;
};

const buildWhatsAppPayload = (payload, destination) => {
  const to = normalizePhoneNumber(payload.to);
  const selectedType = (
    destination.message_type ||
    payload.message_type ||
    (destination.template || payload.template_name ? 'template' : 'text')
  );
  const messageType = typeof selectedType === 'string' ? selectedType.toLowerCase() : '';

  if (messageType === 'template') {
    const templateConfig = destination.template || {};
    const name = templateConfig.name || payload.template_name;
    if (typeof name !== 'string' || !name.trim()) {
      throw new Error('WhatsApp template message requires destination.template.name or payload.template_name');
    }

    const languageCode = templateConfig.language || payload.template_language || DEFAULT_LANGUAGE_CODE;
    if (typeof languageCode !== 'string' || !languageCode.trim()) {
      throw new Error('WhatsApp template language must be a language code');
    }
    const components = buildTemplateComponents(templateConfig, payload);

    const template = {
      name,
      language: { code: languageCode },
    };

    if (components.length) {
      template.components = components;
    }

    return {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'template',
      template,
    };
  }

  if (messageType === 'text') {
    const body = payload.body !== undefined ? payload.body : payload.text;
    if (typeof body !== 'string' || !body.trim() || body.length > 4096) {
      throw new Error('WhatsApp text message requires payload.body or payload.text with at most 4096 characters');
    }

    const previewUrl = payload.preview_url ?? destination.preview_url ?? false;
    if (typeof previewUrl !== 'boolean') {
      throw new Error('WhatsApp preview_url must be a boolean');
    }

    return {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'text',
      text: {
        preview_url: previewUrl,
        body,
      },
    };
  }

  throw new Error('Unsupported WhatsApp message_type. Supported: template, text');
};

const buildWhatsAppUrl = destination => {
  const { phone_number_id: phoneNumberId, api_version: apiVersion = DEFAULT_API_VERSION } = destination;
  if (typeof phoneNumberId !== 'string' || !/^\d+$/.test(phoneNumberId)) {
    throw new Error('WhatsApp destination.phone_number_id must be a string of digits');
  }

  if (typeof apiVersion !== 'string' || !/^v\d+\.\d+$/.test(apiVersion)) {
    throw new Error('WhatsApp destination.api_version must be a Graph API version such as v21.0');
  }

  let url;
  try {
    url = new URL(destination.base_url ?? DEFAULT_GRAPH_BASE_URL);
  } catch {
    throw new Error('WhatsApp destination.base_url must be an HTTPS URL');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('WhatsApp destination.base_url must be an HTTPS URL without credentials, query, or fragment');
  }
  const base = url.href.replace(/\/+$/, '');
  if (base !== DEFAULT_GRAPH_BASE_URL && base !== process.env.WHATSAPP_CLOUD_TRUSTED_BASE_URL) {
    throw new Error('WhatsApp destination.base_url is not approved by the server');
  }
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/${apiVersion}/${phoneNumberId}/messages`;
  return url.href;
};

module.exports = {
  buildWhatsAppPayload,
  buildWhatsAppUrl,
  isWhatsAppDestination,
  normalizePhoneNumber,
};
