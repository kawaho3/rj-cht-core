// A lossless, closed profile for CHT monthly aggregate counts. Clinical records never enter this mapper.
const { v5 } = require('uuid');
const { check, exact, month, uid, MAX_VALUES } = require('./fhir_r4_dhis2_interoperability_bridge_schema');

const base = 'https://github.com/kawaho3/rj-cht-core/fhir/';
const extensionBase = base + 'StructureDefinition/';
const dimensions = ['categoryOptionCombo', 'attributeOptionCombo'];
const valid = test => check(test, 'INVALID_REPORT');
const identity = row => [row.orgUnit, row.dataElement, ...dimensions.map(k => row[k] || '')].join('/');
const only = array => {
  valid(Array.isArray(array) && array.length === 1);
  return array[0];
};
const identifier = (item, system) => {
  valid(exact(item, ['system', 'value']) && item.system === base + system && uid(item.value));
  return item.value;
};

const normalize = input => {
  valid(exact(input, ['dataSet', 'period', 'dataValues'], ['completeDate', 'orgUnit']));
  const { dataSet, period, dataValues } = input;
  valid(uid(dataSet) && month(period) && Array.isArray(dataValues) && dataValues.length <= MAX_VALUES);
  valid(input.orgUnit === undefined || uid(input.orgUnit));
  valid(input.completeDate === undefined ||
    (typeof input.completeDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.completeDate)));
  const seen = new Set();
  const rows = dataValues.map(raw => {
    valid(exact(raw, ['dataElement', 'value'], ['orgUnit', ...dimensions]));
    const orgUnit = raw.orgUnit === undefined ? input.orgUnit : raw.orgUnit;
    valid(uid(orgUnit) && (!input.orgUnit || input.orgUnit === orgUnit) && uid(raw.dataElement));
    valid(typeof raw.value === 'number' || typeof raw.value === 'string');
    const value = String(raw.value);
    valid(/^(0|[1-9]\d{0,9})$/.test(value) && Number(value) <= 0x7fffffff);
    const row = { orgUnit, dataElement: raw.dataElement, value };
    for (const dim of dimensions) {
      if (Object.hasOwn(raw, dim)) {
        valid(uid(raw[dim]));
        row[dim] = raw[dim];
      }
    }
    valid(!seen.has(identity(row)));
    seen.add(identity(row));
    return row;
  });
  rows.sort((a, b) => Number(identity(a) > identity(b)) - Number(identity(a) < identity(b)));
  return { dataSet, period, dataValues: rows };
};

const toFHIR = input => {
  const { dataSet, period, dataValues } = normalize(input);
  const entry = dataValues.map(row => {
    const resource = {
      resourceType: 'Observation',
      status: 'final',
      code: { coding: [{ system: base + 'dataElement', code: row.dataElement }] },
      subject: { type: 'Location', identifier: { system: base + 'orgUnit', value: row.orgUnit } },
      effectiveDateTime: period.slice(0, 4) + '-' + period.slice(4),
      valueInteger: Number(row.value),
    };
    const extension = dimensions.filter(dim => row[dim]).map(dim => ({
      url: extensionBase + dim, valueCode: row[dim],
    }));
    if (extension.length) {
      resource.extension = extension;
    }
    const fullUrl = 'urn:uuid:' + v5([dataSet, period, identity(row)].join('/'), v5.URL);
    return { fullUrl, resource };
  });
  const bundle = {
    resourceType: 'Bundle', type: 'collection',
    identifier: { system: base + 'monthly-report', value: dataSet + '/' + period },
  };
  if (entry.length) {
    bundle.entry = entry;
  }
  return bundle;
};

const toDHIS = bundle => {
  valid(exact(bundle, ['resourceType', 'type', 'identifier'], ['entry']));
  valid(bundle.resourceType === 'Bundle' && bundle.type === 'collection');
  valid(exact(bundle.identifier, ['system', 'value']) && bundle.identifier.system === base + 'monthly-report');
  valid(typeof bundle.identifier.value === 'string');
  const [dataSet, period, extra] = bundle.identifier.value.split('/');
  valid(uid(dataSet) && month(period) && extra === undefined);
  const date = period.slice(0, 4) + '-' + period.slice(4);
  const entries = bundle.entry === undefined ? [] : bundle.entry;
  valid(Array.isArray(entries) && entries.length <= MAX_VALUES);
  const dataValues = entries.map(item => {
    valid(exact(item, ['resource'], ['fullUrl']));
    valid(item.fullUrl === undefined ||
      typeof item.fullUrl === 'string' && /^urn:uuid:[a-f0-9-]{36}$/.test(item.fullUrl));
    const obs = item.resource;
    const fields = ['resourceType', 'status', 'code', 'subject', 'effectiveDateTime', 'valueInteger'];
    valid(exact(obs, fields, ['extension']));
    valid(obs.resourceType === 'Observation' && obs.status === 'final' && obs.effectiveDateTime === date);
    valid(exact(obs.subject, ['type', 'identifier']) && obs.subject.type === 'Location');
    valid(exact(obs.code, ['coding']) && Number.isInteger(obs.valueInteger));
    const code = only(obs.code.coding);
    valid(exact(code, ['system', 'code']) && code.system === base + 'dataElement');
    const row = {
      dataElement: code.code, orgUnit: identifier(obs.subject.identifier, 'orgUnit'), value: obs.valueInteger,
    };
    if (obs.extension !== undefined) {
      valid(Array.isArray(obs.extension) && obs.extension.length <= dimensions.length);
      for (const field of obs.extension) {
        valid(exact(field, ['url', 'valueCode']));
        const dim = dimensions.find(name => extensionBase + name === field.url);
        valid(dim && !Object.hasOwn(row, dim));
        row[dim] = field.valueCode;
      }
    }
    return row;
  });
  return normalize({ dataSet, period, dataValues });
};

module.exports = { toFHIR, toDHIS, identity, normalize };
