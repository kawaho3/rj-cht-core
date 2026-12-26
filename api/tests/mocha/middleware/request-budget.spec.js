const { expect } = require('chai');
const sinon = require('sinon');
const { RateLimiterMemory } = require('rate-limiter-flexible');
const serverUtils = require('../../../src/server-utils');
const middleware = require('../../../src/middleware/request-budget');

describe('Request budget before expensive API routes', () => {
  afterEach(() => sinon.restore());

  it('bounds a shared peer, ignores changes to earlier proxy entries and recovers next window', async () => {
    const clock = sinon.useFakeTimers();
    const limited = sinon.stub(serverUtils, 'rateLimited');
    const next = sinon.spy();
    const res = { set: sinon.spy() };
    const req = { ip: '192.0.2.11', ips: ['192.0.2.11', '192.0.2.12'] };
    for (let i = 0; i < 1200; i++) {
      await middleware(req, res, next);
    }
    expect(next.callCount).to.equal(1200);
    expect(limited.called).to.equal(false);
    const changed = { ip: '192.0.2.13', ips: ['192.0.2.13', '192.0.2.12'] };
    await middleware(changed, res, next);
    expect(next.callCount).to.equal(1200);
    sinon.assert.calledOnceWithExactly(limited, changed, res);
    sinon.assert.calledOnceWithExactly(res.set, 'Retry-After', '1');
    await middleware({ ip: '192.0.2.14', ips: [] }, res, next);
    expect(next.callCount).to.equal(1201);
    clock.tick(1001);
    await middleware(req, res, next);
    expect(next.callCount).to.equal(1202);
    expect(limited.callCount).to.equal(1);
  });

  it('propagates a counter failure without calling the handler or misreporting an over-limit client', async () => {
    const err = new Error('counter unavailable');
    sinon.stub(RateLimiterMemory.prototype, 'consume').rejects(err);
    const limited = sinon.stub(serverUtils, 'rateLimited');
    const next = sinon.spy();
    await middleware({ ip: '192.0.2.15' }, {}, next);
    sinon.assert.calledOnceWithExactly(next, err);
    expect(limited.called).to.equal(false);
  });
});
