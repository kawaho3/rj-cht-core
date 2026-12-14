/* global document, window, fetch, Blob, Option, matchesRule, validAnswer */
'use strict';

const byId = id => document.getElementById(id);
const draft = byId('draft');
const review = byId('review');
const download = byId('export');
const example = draft.value;
let current;
let revision = 0;

const reset = () => {
  revision++;
  current = undefined;
  review.checked = false;
  download.disabled = true;
  byId('error').textContent = '';
  byId('state').textContent = 'Awaiting validation';
  byId('result').hidden = true;
  byId('questions').replaceChildren();
  byId('outcome').textContent = '';
  byId('empty').hidden = false;
  byId('result').querySelectorAll('details').forEach(item => item.open = false);
};

const send = async (path, data) => {
  const response = await fetch(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.error);
  }
  return result;
};

const question = ({ name, type, label, required }) => {
  const row = document.createElement('label');
  row.className = 'field';
  const hint = document.createElement('small');
  hint.textContent = ` · ${type}${required ? ' · required' : ''}`;
  const input = document.createElement(type === 'yes/no' ? 'select' : 'input');
  if (type === 'yes/no') {
    input.append(new Option('Select an answer', ''), new Option('Yes', 'yes'), new Option('No', 'no'));
  } else {
    input.type = ['integer', 'decimal'].includes(type) ? 'number' : type;
    input.step = type === 'decimal' ? 'any' : '1';
  }
  input.required = required;
  input.name = name;
  input.autocomplete = 'off';
  row.append(label, hint, input);
  return row;
};

const testRule = () => {
  const { rule, fields } = current;
  const inputs = byId('questions').querySelectorAll('input,select');
  const result = byId('outcome');
  result.classList.remove('matches');
  let matches = false;
  for (const [index, input] of inputs.entries()) {
    const { type, label } = fields[index];
    const raw = input.value.trim();
    if (input.validity.valueMissing) {
      result.textContent = `Complete “${label}” to test the alert.`;
      return;
    }
    if (!input.validity.valid || (raw && !validAnswer(type, raw))) {
      result.textContent = `Check the ${type} answer for “${label}”.`;
      return;
    }
    if (input.name === rule.field && raw !== '') {
      matches = matchesRule(rule, type, raw);
    }
  }
  result.classList.toggle('matches', matches);
  result.textContent = matches ? 'Match · Sentinel would queue an SMS.' : 'No match · No SMS would be queued.';
};

byId('questions').addEventListener('input', testRule);
draft.addEventListener('input', reset);
byId('sample').onclick = () => {
  draft.value = example;
  reset();
  draft.focus();
};

byId('preview').onclick = async () => {
  reset();
  const version = revision;
  byId('state').textContent = 'Validating…';
  try {
    const output = await send('/preview', { draft: draft.value });
    if (version !== revision) {
      return;
    }
    current = output;
    byId('title').textContent = output.properties.title;
    byId('questions').replaceChildren(...output.fields.map(question));
    byId('rule').textContent = output.draft.trim().split('\n').at(-1);
    byId('xml').textContent = output.xform;
    const { properties, settings } = output;
    byId('settings').textContent = JSON.stringify({ properties, settings }, null, 2);
    byId('state').textContent = 'Validated locally';
    byId('empty').hidden = true;
    byId('result').hidden = false;
    testRule();
    byId('title').focus({ preventScroll: true });
    if (window.matchMedia('(max-width: 780px)').matches) {
      byId('result').scrollIntoView({ block: 'start' });
    }
  } catch (error) {
    if (version === revision) {
      byId('state').textContent = 'Needs correction';
      byId('error').textContent = error.message;
    }
  }
};

review.onchange = () => {
  download.disabled = !review.checked || !current;
};

download.onclick = async () => {
  if (!review.checked || !current) {
    return;
  }
  const version = revision;
  try {
    const data = await send('/export', { draft: draft.value, fingerprint: current.fingerprint, reviewed: true });
    if (version !== revision || !review.checked) {
      return;
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    link.download = `${data.id}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  } catch (error) {
    byId('error').textContent = error.message;
  }
};

// Leave the deterministic editor available even when the optional on-device model is absent.
const enableAssistant = async () => {
  const model = window.LanguageModel;
  if (!model || await model.availability() !== 'available') {
    return;
  }
  const assist = byId('assist');
  assist.hidden = false;
  byId('model').textContent = 'On-device AI can rephrase a rough draft. Check its wording before validation.';
  assist.onclick = async () => {
    reset();
    const version = revision;
    const source = draft.value;
    assist.disabled = true;
    let session;
    try {
      session = await model.create();
      const suggestion = await session.prompt([
        'Rewrite this request as a form draft. Return plain text only, one instruction per line.',
        'Keep field names, thresholds and message unchanged. Use only text, integer, decimal, date or yes/no.',
        'End with a reporter rule for yes/no or a number using at least, at most, greater than, less than or equal to.',
        'Use the following example for syntax only. Do not add unrelated information.',
        example, 'Request', source,
      ].join('\n'));
      if (version === revision) {
        // Treat model output as an untrusted draft, never as XML, settings or executable code.
        await send('/preview', { draft: suggestion });
        if (version === revision) {
          draft.value = suggestion;
          reset();
          byId('state').textContent = 'Check suggested wording';
        }
      }
    } catch {
      if (version === revision) {
        byId('error').textContent = 'No supported suggestion was produced. Your draft is unchanged.';
      }
    } finally {
      session?.destroy();
      assist.disabled = false;
    }
  };
};

enableAssistant().catch(() => {
  byId('model').textContent = 'On-device AI is unavailable. Use the supported wording above.';
});
