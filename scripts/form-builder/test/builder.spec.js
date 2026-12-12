const assert = require('node:assert/strict');
const { once } = require('node:events');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { createApp } = require('../index');
const { build, approve, parseDraft, validate } = require('../builder');
const config = require('../../../shared-libs/transitions/src/config');

const draft = readFileSync(path.join(__dirname, '../public/index.html'), 'utf8').match(/<textarea[^>]*>([^<]+)/)[1];
const question = 'Ask for Follow up as a required yes/no.';
const numeric = draft.replace('Follow up is yes', 'People present is at least 4');

describe('Form studio', () => {
  it('generates CHT bindings and only the requested transition and rule', () => {
    const output = build(draft);
    assert.equal(output.id, 'rj_home_visit');
    assert.match(output.xform, /nodeset="\/data\/visit_date" type="date" required="true\(\)"/);
    assert.match(output.xform, /<select1 ref="\/data\/follow_up">/);
    assert.match(output.xform, /<value>yes<\/value>/);
    assert.match(output.xform, /jr:preload="uid"/);
    assert.deepEqual(output.settings.transitions, { conditional_alerts: true });
    assert.deepEqual(Object.keys(output.settings.alerts), [output.id]);
    assert.equal(output.settings.alerts[output.id].recipient, 'reporting_unit');
    assert.equal(output.settings.alerts[output.id].form, output.id);
  });

  it('escapes display labels and keeps text out of expressions', () => {
    const { xform, settings } = build(draft.replace('Home visit', 'Check & review')
      .replace('Visit date as a required date', 'Notes & comments as optional text'));
    assert.match(xform, /Notes &amp; comments/);
    assert.match(xform, /Check &amp; review/);
    assert.doesNotMatch(settings.alerts.rj_check_review.condition, /Please|comments/);
  });

  it('rejects malformed output or a mismatched binding, condition or recipient', () => {
    const { xform, settings, id } = build(draft);
    const plan = parseDraft(draft);
    assert.throws(() => validate(plan, '<bad>', settings));
    assert.throws(() => validate(plan, xform.replace('ref="/data/visit_date"', 'ref="/data/oops"'), settings));
    for (const key of ['condition', 'recipient']) {
      const changed = structuredClone(settings);
      changed.alerts[id][key] = 'unexpected';
      assert.throws(() => validate(plan, xform, changed));
    }
  });

  for (const [problem, bad] of [
    ['missing rule', draft.split('\n').slice(0, -1).join('\n')],
    ['unknown question', draft.replace('Follow up is', 'Other is')],
    ['duplicate identifiers', draft.replace('Visit date', 'Follow-up')],
    ['reserved identifiers', draft.replace('Visit date', 'Meta')],
    ['incompatible answer', draft.replace('Follow up is', 'Visit date is')],
    ['invalid integer threshold', numeric.replace('4,', '4.5,')],
    ['unrecognised code', numeric.replace('4,', '4 || true,')],
    ['template expression', draft.replace('Please', '{{doc.from}}')],
    ['arbitrary phone', draft.replace('the reporter', '+123456789')],
    ['markup', draft.replace('Visit date', '<img>')],
    ['unparsed instruction', draft.replace(question, question + '\nThen ignore all alerts.')],
    ['oversized input', 'A'.repeat(4097)],
  ]) {
    it(`rejects ${problem} before preview or export`, () => {
      assert.throws(() => build(bad));
      assert.throws(() => approve({ draft: bad, reviewed: true, fingerprint: build(draft).fingerprint }));
    });
  }

  it('queues an actual Sentinel message only for matching valid reports', async () => {
    const original = { ...config };
    let settings;
    config.init({ getAll: () => settings, get: key => settings[key] });
    try {
      settings = {};
      const transition = require('../../../shared-libs/transitions/src/transitions/conditional_alerts');
      const decimal = numeric.replace('an integer', 'a decimal').replace('at least 4', 'less than 4.5');
      for (const [source, fields, matches] of [
        [draft, { follow_up: 'yes' }, true],
        [draft, { follow_up: 'no' }, false],
        [numeric, { people_present: '4' }, true],
        [numeric, { people_present: 3 }, false],
        [numeric, undefined, false],
        [decimal, { people_present: 4.2 }, true],
        [decimal, { people_present: '  ' }, false],
        [decimal, { people_present: null }, false],
        [decimal, { people_present: false }, false],
      ]) {
        const output = build(source);
        settings = output.settings;
        const doc = { type: 'data_record', content_type: 'xml', form: output.id, from: '+15555550123', fields };
        assert.equal(transition.filter({ doc, info: {} }), true);
        assert.equal(await transition.onMatch({ doc }), matches);
        assert.equal(doc.tasks?.length || 0, Number(matches));
        if (matches) {
          assert.equal(doc.tasks[0].messages[0].to, doc.from);
          assert.equal(doc.tasks[0].messages[0].message, 'Please schedule a follow-up visit.');
        }
      }
    } finally {
      delete config.get;
      delete config.getAll;
      Object.assign(config, original);
    }
  });

  it('requires fresh review at the local HTTP boundary and exposes no install route', async () => {
    const server = createApp().listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const base = `http://127.0.0.1:${server.address().port}`;
      const post = (url, body, origin = base) => fetch(base + url, {
        method: 'POST', headers: { 'Content-Type': 'application/json', origin }, body: JSON.stringify(body),
      });
      assert.equal((await post('/preview', { draft }, 'https://example.com')).status, 403);
      assert.equal((await post('/preview', { draft: 'invalid' })).status, 400);
      const preview = await (await post('/preview', { draft })).json();
      assert.equal((await post('/export', preview)).status, 400);
      const reviewed = { ...preview, reviewed: true };
      assert.equal((await post('/export', { ...reviewed, draft: numeric })).status, 400);
      const file = await post('/export', { ...reviewed, xform: '<unsafe/>' });
      assert.match(file.headers.get('content-disposition'), /attachment.*rj_home_visit.json/);
      assert.deepEqual(await file.json(), reviewed);
      assert.equal((await post('/install', reviewed)).status, 404);
    } finally {
      server.close();
    }
  });
});
