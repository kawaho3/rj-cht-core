const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const xml = require('xmlbuilder');
const { xml2js } = require('xml-js');

const types = { text: 'string', integer: 'int', decimal: 'decimal', date: 'date', 'yes/no': 'string' };
const operators = { 'at least': '>=', 'at most': '<=', 'greater than': '>', 'less than': '<', 'equal to': '===' };
const slug = label => label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const digest = value => createHash('sha256').update(value).digest('hex');

const check = (ok, message) => {
  if (!ok) {
    throw new Error(message);
  }
};

const parseDraft = draft => {
  check(typeof draft === 'string' && draft.length <= 4096, 'Use up to 4,096 characters.');
  const lines = draft.split(/\r?\n/).map(line => line.trim().replace(/\.$/, '')).filter(Boolean);
  const header = /^(?:create|make) (?:a |an )?(.+?) form$/i.exec(lines.shift() || '');
  check(header, 'Begin with “Create a Home visit form.”');
  const title = header[1].trim();
  const id = `rj_${slug(title)}`;
  check(/^[a-z0-9][a-z0-9 '&-]{0,59}$/i.test(title) && slug(title), 'Use a short, plain English form name.');
  check(lines.length >= 2 && lines.length <= 21, 'Add 1–20 questions and one final alert rule.');
  const rule = lines.pop();
  const ask = /^(?:ask for|record|collect) (.+?) as (?:a |an )?(?:(required|optional) )?(.+?)(?: field)?$/i;
  const fields = [];
  for (const [index, line] of lines.entries()) {
    const question = ask.exec(line);
    check(question && Object.hasOwn(types, question[3].toLowerCase()),
      `Question ${index + 1} should look like “Ask for Age as a required integer.”`);
    const label = question[1].trim();
    const name = slug(label);
    check(/^[a-z][a-z0-9 '&()-]{0,59}$/i.test(label), `Use a short plain label for question ${index + 1}.`);
    check(!['inputs', 'meta', 'patient_uuid', 'patient_id', 'data', 'constructor', 'prototype'].includes(name),
      `“${label}” is reserved. Choose another question label.`);
    check(!fields.some(field => field.name === name), `Duplicate question “${label}”.`);
    fields.push({ name, label, type: question[3].toLowerCase(), required: question[2]?.toLowerCase() === 'required' });
  }

  const match = /^if (.+?) is (.+?), send "([^"\r\n]+)" to the reporter$/i.exec(rule);
  check(match, 'End with a rule such as “If Follow up is yes, send "Please call back" to the reporter.”');
  const field = fields.find(item => item.label.toLowerCase() === match[1].toLowerCase());
  check(field, 'The alert must name an existing question exactly.');
  const test = match[2].toLowerCase();
  const message = match[3];
  check(message.trim() && message.length <= 160 && !/[{}<>\p{Cc}\p{Cf}]/u.test(message),
    'Use 1–160 characters of plain message text without markup, placeholders or control characters.');
  const ref = `doc.fields.${field.name}`;
  let comparison;
  if (test === 'yes' || test === 'no') {
    check(field.type === 'yes/no', 'A yes or no rule needs a yes/no question.');
    comparison = `${ref} === "${test}"`;
  } else {
    check(/^(?:at least|at most|greater than|less than|equal to) -?\d+(?:\.\d+)?$/.test(test),
      'Use a supported comparison and a plain number.');
    const op = test.slice(0, test.lastIndexOf(' '));
    const value = Number(test.slice(test.lastIndexOf(' ') + 1));
    check(['decimal', 'integer'].includes(field.type) && Math.abs(value) <= Number.MAX_SAFE_INTEGER &&
      (field.type !== 'integer' || Number.isInteger(value)), 'Use a numeric question and a matching finite threshold.');
    // XML submissions may have string values. Never coerce missing answers, booleans or blanks to zero.
    comparison = `(typeof ${ref} === "number" || (typeof ${ref} === "string" && ${ref}.trim() !== ""))` +
      ` && Number.isFinite(Number(${ref})) && Number(${ref}) ${operators[op]} ${value}`;
  }
  const condition = `!!doc.fields && ${comparison}`;
  // This transition interprets occurrences of the form ID as a request for report history.
  check(!condition.includes(id), 'Rename the form to avoid a Sentinel report-history reference.');
  return { id, title, fields, condition, message };
};

const createXform = ({ id, title, fields }) => {
  const root = xml.create('h:html', { encoding: 'UTF-8' }).att({
    xmlns: 'http://www.w3.org/2002/xforms',
    'xmlns:h': 'http://www.w3.org/1999/xhtml',
    'xmlns:jr': 'http://openrosa.org/javarosa',
  });
  const head = root.ele('h:head');
  head.ele('h:title', title);
  const model = head.ele('model');
  const data = model.ele('instance').ele('data', { id, version: '1' });
  const body = root.ele('h:body');
  for (const { name, type, required, label } of fields) {
    data.ele(name);
    const ref = `/data/${name}`;
    const bind = model.ele('bind', { nodeset: ref, type: types[type] });
    if (required) {
      bind.att('required', 'true()');
    }
    const choice = type === 'yes/no';
    const input = body.ele(choice ? 'select1' : 'input', { ref });
    input.ele('label', label);
    if (choice) {
      for (const answer of ['Yes', 'No']) {
        const item = input.ele('item');
        item.ele('label', answer);
        item.ele('value', answer.toLowerCase());
      }
    }
  }
  data.ele('meta', { tag: 'hidden' }).ele('instanceID');
  model.ele('bind', {
    nodeset: '/data/meta/instanceID', type: 'string', readonly: 'true()', 'jr:preload': 'uid',
  });
  return root.end({ pretty: true });
};

const validate = (plan, xform, settings) => {
  const { id, title, fields, condition, message } = plan;
  const html = xml2js(xform, { compact: true, alwaysArray: ['bind', 'input', 'select1'] })['h:html'];
  const head = html['h:head'];
  const data = head.model.instance.data;
  const binds = head.model.bind;
  const body = html['h:body'];
  const controls = [...(body.input || []), ...(body.select1 || [])];
  check(head['h:title']._text === title && data._attributes.id === id && data.meta.instanceID &&
    binds.length === fields.length + 1 && controls.length === fields.length &&
    binds.at(-1)._attributes.nodeset === '/data/meta/instanceID' && binds.at(-1)._attributes['jr:preload'] === 'uid',
  'The generated form model is invalid.');
  for (const { name, type, required, label } of fields) {
    const ref = `/data/${name}`;
    const bind = binds.find(node => node._attributes.nodeset === ref)?._attributes;
    const input = controls.find(node => node._attributes.ref === ref);
    const options = input?.item?.map(item => item.value._text);
    check(Object.hasOwn(data, name) && bind?.type === types[type] &&
      bind.required === (required ? 'true()' : undefined) && input?.label._text === label &&
      isDeepStrictEqual(options, type === 'yes/no' ? ['yes', 'no'] : undefined), `Invalid binding for ${label}.`);
  }
  check(isDeepStrictEqual(settings, {
    transitions: { conditional_alerts: true },
    alerts: { [id]: { form: id, condition, message, recipient: 'reporting_unit' } },
  }), 'The generated alert does not match the reviewed rule.');
};

const build = draft => {
  const plan = parseDraft(draft);
  const { id, title, fields, condition, message } = plan;
  const xform = createXform(plan);
  const settings = {
    transitions: { conditional_alerts: true },
    alerts: { [id]: { form: id, condition, recipient: 'reporting_unit', message } },
  };
  validate(plan, xform, settings);
  const properties = { title, context: { person: false, place: false } };
  const output = { draft, id, fields, xform, properties, settings };
  return { ...output, fingerprint: digest(JSON.stringify(output)) };
};

const approve = ({ draft, fingerprint, reviewed }) => {
  const output = build(draft);
  check(reviewed === true && fingerprint === output.fingerprint, 'Review the current form and rule before export.');
  return { ...output, reviewed: true };
};

module.exports = { build, approve, validate, parseDraft, digest, check };
