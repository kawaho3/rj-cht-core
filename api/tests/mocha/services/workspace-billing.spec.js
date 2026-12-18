const { createHmac } = require('node:crypto');
const { expect } = require('chai');
const sinon = require('sinon');
const { verifyEvent } = require('../../../src/services/workspace-billing');

describe('Workspace billing', () => {
  const now = 1700000000;
  const secret = 'a'.repeat(32);
  const event = { id: 'evt_1', workspace_id: 'east', version: 1, status: 'active', plan: 'team', seats: 2 };
  const body = Buffer.from(JSON.stringify(event));
  const sign = (raw, timestamp = now) => {
    const message = Buffer.concat([Buffer.from(`${timestamp}.`), raw]);
    const digest = createHmac('sha256', secret).update(message).digest('hex');
    return `t=${timestamp},v1=${digest}`;
  };
  const reject = (raw, header, code) => {
    expect(() => verifyEvent(raw, header)).to.throw().with.property('code', code);
  };

  beforeEach(() => {
    sinon.stub(Date, 'now').returns(now * 1000);
    sinon.stub(process, 'env').value({ ...process.env, WORKSPACE_WEBHOOK_SECRET: secret });
  });

  afterEach(() => sinon.restore());

  it('fails closed when the signing secret is missing or shorter than 32 bytes', () => {
    delete process.env.WORKSPACE_WEBHOOK_SECRET;
    reject(body, sign(body), 503);
    process.env.WORKSPACE_WEBHOOK_SECRET = 'a'.repeat(31);
    reject(body, sign(body), 503);
  });

  it('authenticates the exact JSON bytes including whitespace', () => {
    const pretty = Buffer.from(JSON.stringify(event, null, 2) + '\n');
    expect(verifyEvent(pretty, sign(pretty))).to.deep.equal(event);
    reject(pretty, sign(body), 401);
    reject(event, sign(body), 400);
  });

  it('rejects tampering with the snapshot, timestamp or signing key', () => {
    const header = sign(body);
    reject(Buffer.from(JSON.stringify({ ...event, seats: 25 })), header, 401);
    reject(body, header.replace(String(now), String(now + 1)), 401);
    process.env.WORKSPACE_WEBHOOK_SECRET = 'b'.repeat(32);
    reject(body, header, 401);
  });

  it('rejects missing, malformed or ambiguous signature headers', () => {
    const header = sign(body);
    for (const value of [
      undefined, [header], '', header.slice(0, -1), header + '0', header + ',' + header,
      header.replace('v1=', 'v2='), header.slice(0, -1) + 'z'
    ]) {
      reject(body, value, 401);
    }
  });

  it('accepts at most five minutes of clock skew in either direction', () => {
    for (const direction of [-1, 1]) {
      expect(verifyEvent(body, sign(body, now + direction * 300))).to.deep.equal(event);
      reject(body, sign(body, now + direction * 301), 401);
    }
  });

  it('authenticates before parsing JSON and limits raw bodies to 8 KiB', () => {
    const invalid = Buffer.from('{');
    reject(invalid, sign(body), 401);
    reject(invalid, sign(invalid), 400);
    const limit = Buffer.from(body.toString().padEnd(8192));
    expect(verifyEvent(limit, sign(limit))).to.deep.equal(event);
    const oversized = Buffer.concat([limit, Buffer.from(' ')]);
    reject(oversized, sign(oversized), 400);
  });

  it('requires exactly the snapshot fields, valid IDs and a positive safe integer version', () => {
    for (const value of [
      null, [event], {}, { ...event, seats: undefined }, { ...event, extra: true },
      { ...event, id: 1 }, { ...event, id: 'bad/id' }, { ...event, id: 'a'.repeat(101) },
      { ...event, workspace_id: 'East' }, { ...event, workspace_id: '-east' },
      { ...event, workspace_id: 'a'.repeat(65) }, { ...event, workspace_id: ['east'] },
      { ...event, version: 0 }, { ...event, version: 1.5 }, { ...event, version: '1' },
      { ...event, version: Number.MAX_SAFE_INTEGER + 1 }, { ...event, status: 'pending' }
    ]) {
      const raw = Buffer.from(JSON.stringify(value));
      reject(raw, sign(raw), 400);
    }
  });

  it('accepts solo and team seat boundaries for active and inactive subscriptions', () => {
    for (const fields of [
      { plan: 'solo', seats: 1, status: 'active' },
      { plan: 'team', seats: 1, status: 'past_due' },
      { plan: 'team', seats: 25, status: 'canceled' }
    ]) {
      const snapshot = {
        id: 'A_-0'.repeat(25), workspace_id: 'a'.repeat(64), version: Number.MAX_SAFE_INTEGER, ...fields
      };
      const raw = Buffer.from(JSON.stringify(snapshot));
      expect(verifyEvent(raw, sign(raw))).to.deep.equal(snapshot);
    }
  });

  it('rejects unknown plans, invalid seat counts and counts above the plan limit', () => {
    for (const fields of [
      { plan: 'other' }, { plan: 'solo', seats: 2 }, { plan: 'solo', seats: '1' },
      { seats: 0 }, { seats: 26 }, { seats: 1.5 }, { seats: '2' }
    ]) {
      const raw = Buffer.from(JSON.stringify({ ...event, ...fields }));
      reject(raw, sign(raw), 400);
    }
  });
});
