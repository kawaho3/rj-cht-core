'use strict';

// The local preview and the Sentinel generator must agree on what counts as a numeric answer.
const numbers = {
  integer: { pattern: /^[+-]?\d+$/, valid: 'isSafeInteger' },
  decimal: { pattern: /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/, valid: 'isFinite' },
};

const validAnswer = (type, raw) => {
  if (!Object.hasOwn(numbers, type)) {
    return true;
  }
  const { pattern, valid } = numbers[type];
  const numeric = typeof raw === 'number' || (typeof raw === 'string' && pattern.test(raw.trim()));
  return numeric && Number[valid](Number(raw));
};

// Interpret only the reviewed comparison. Never execute a generated condition in the browser.
const compare = {
  '===': (a, b) => a === b,
  '<': (a, b) => a < b,
  '>': (a, b) => a > b,
  '<=': (a, b) => a <= b,
  '>=': (a, b) => a >= b,
};

const matchesRule = ({ operator, value }, type, answer) => {
  if (!Object.hasOwn(compare, operator) || !validAnswer(type, answer)) {
    return false;
  }
  return compare[operator](typeof value === 'number' ? Number(answer) : answer, value);
};

// Also used by the Node generator and tests against the real Sentinel transition.
if (typeof module !== 'undefined') {
  module.exports = { numbers, matchesRule };
}
