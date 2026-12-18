const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const { parse } = require('yaml');

const method = /^(get|post|put|patch|delete|head|options|trace)$/;
const read = file => parse(fs.readFileSync(file, 'utf8'));
const check = spec => {
  assert.match(spec.openapi, /^3\.[01]\./);
  assert.ok(spec.info?.version && spec.info.title, 'Missing API metadata');
  let count = 0;
  const ids = new Set();
  for (const [route, handlers] of Object.entries(spec.paths)) {
    assert.match(route, /^\//);
    for (const [verb, op] of Object.entries(handlers)) {
      if (!method.test(verb)) {
        continue;
      }
      count++;
      const name = verb + ' ' + route;
      assert.ok(Object.keys(op.responses || {}).length, name + ' needs response contracts');
      if (op.operationId) {
        assert.ok(!ids.has(op.operationId), 'Duplicate operationId ' + op.operationId);
        ids.add(op.operationId);
      }
    }
  }
  assert.ok(count, 'No operations found');
  const references = obj => {
    if (obj && typeof obj === 'object') {
      if (obj.$ref) {
        assert.match(obj.$ref, /^#\//, 'Only local references may be resolved');
        const parts = obj.$ref.slice(2).split('/').map(p => p.replaceAll('~1', '/').replaceAll('~0', '~'));
        const target = parts.reduce((value, key) => value && Object.hasOwn(value, key) && value[key], spec);
        assert.ok(target, 'Broken reference ' + obj.$ref);
      }
      Object.values(obj).forEach(references);
    }
  };
  references(spec);
  return count;
};

// Preserve existing wire shapes. Changes that need incompatible semantics get a versioned endpoint.
const compare = (before, after, at = 'API') => {
  assert.ok(after !== undefined, 'Removed ' + at);
  if (!before || typeof before !== 'object') {
    assert.deepEqual(after, before, 'Changed ' + at);
    return;
  }
  const annotations = ['description', 'example', 'examples', 'summary', 'tags', 'externalDocs', 'title'];
  const dictionary = /\.(properties|schemas|parameters|responses|headers|content)$/.test(at);
  if (Array.isArray(before)) {
    assert.deepEqual(after, before, 'Changed ' + at);
    return;
  }
  if (method.test(at.split('.').at(-1)) || at.endsWith('.requestBody') || before.properties || before.in) {
    for (const key of ['required', 'security']) {
      assert.deepEqual(after[key], before[key], 'Changed ' + at + '.' + key);
    }
  }
  for (const [key, value] of Object.entries(before)) {
    if (!dictionary && annotations.includes(key)) {
      continue;
    }
    if (key !== 'parameters' || !Array.isArray(value)) {
      compare(value, after[key], at + '.' + key);
    }
  }
  if (Array.isArray(before.parameters) || Array.isArray(after.parameters)) {
    const id = param => param.$ref || param.in + ':' + param.name;
    const old = new Map((before.parameters || []).map(p => [id(p), p]));
    for (const param of after.parameters || []) {
      if (old.has(id(param))) {
        compare(old.get(id(param)), param, at + '.' + id(param));
        old.delete(id(param));
      } else {
        assert.ok(!param.required && !param.$ref, 'New required or referenced parameter at ' + at);
      }
    }
    assert.equal(old.size, 0, 'Removed parameters at ' + at);
  }
  if (!before.requestBody && after.requestBody?.required) {
    throw new Error('New required body at ' + at);
  }
};

const verify = (before, after) => {
  const count = check(after);
  if (before) {
    check(before);
    for (const section of ['paths', 'components', 'security']) {
      if (before[section]) {
        compare(before[section], after[section], section);
      }
    }
  }
  return count;
};

if (require.main === module) {
  const root = process.argv[2];
  const generated = 'shared-libs/cht-datasource/docs/openapi.json';
  const files = cwd => execFileSync('git', ['ls-files', '-z', '--', 'core/*/openapi.y*ml'], { cwd, encoding: 'utf8' })
    .split('\0').filter(Boolean);
  const old = files(root);
  for (const file of new Set([generated, ...old, ...files('.')])) {
    const previous = file === generated || old.includes(file) ? read(path.join(root, file)) : null;
    console.log(file, verify(previous, read(file)), 'verified operations');
  }
}

module.exports = { verify };
