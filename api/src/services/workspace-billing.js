const { createHmac, timingSafeEqual } = require('node:crypto');
const { AuthenticationError, BadRequestError } = require('../errors');

const MAX_EVENT_BYTES = 8 * 1024;
const MAX_CLOCK_SKEW_SECONDS = 300;
const SIGNATURE = /^t=([1-9]\d{0,14}),v1=([a-fA-F0-9]{64})$/;
const EVENT_FIELDS = ['id', 'workspace_id', 'version', 'status', 'plan', 'seats'];
const isWorkspaceId = value => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(value);

const hasEventFields = event => event && typeof event === 'object' && !Array.isArray(event) &&
  Object.keys(event).length === EVENT_FIELDS.length && EVENT_FIELDS.every(field => Object.hasOwn(event, field));

const validSeats = (plan, seats) => {
  if (plan === 'solo') {
    return seats === 1;
  }
  return plan === 'team' && Number.isInteger(seats) && seats >= 1 && seats <= 25;
};

const validateEvent = event => {
  if (!hasEventFields(event) ||
      typeof event.id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(event.id) ||
      !isWorkspaceId(event.workspace_id) ||
      !Number.isSafeInteger(event.version) || event.version < 1 ||
      !['active', 'past_due', 'canceled'].includes(event.status) ||
      !validSeats(event.plan, event.seats)) {
    throw new BadRequestError('Invalid subscription event');
  }
};

const verifyEvent = (body, header) => {
  const secret = process.env.WORKSPACE_WEBHOOK_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) {
    throw Object.assign(new Error('Subscription webhook unavailable'), { code: 503 });
  }
  if (!Buffer.isBuffer(body) || body.length > MAX_EVENT_BYTES) {
    throw new BadRequestError('Invalid subscription body');
  }

  // Authenticate the original request bytes, including JSON whitespace, before parsing.
  const match = typeof header === 'string' && SIGNATURE.exec(header);
  const now = Math.floor(Date.now() / 1000);
  if (!match || Math.abs(now - Number(match[1])) > MAX_CLOCK_SKEW_SECONDS) {
    throw new AuthenticationError('Invalid subscription signature');
  }
  const expected = createHmac('sha256', secret).update(match[1] + '.').update(body).digest();
  if (!timingSafeEqual(expected, Buffer.from(match[2], 'hex'))) {
    throw new AuthenticationError('Invalid subscription signature');
  }

  let event;
  try {
    event = JSON.parse(body.toString('utf8'));
  } catch {
    throw new BadRequestError('Invalid JSON');
  }
  validateEvent(event);
  return event;
};

module.exports = { verifyEvent, validateEvent, isWorkspaceId };
