const PouchDB = require('pouchdb-core').plugin(require('pouchdb-adapter-memory'));
const express = require('express');
const { createHmac, randomUUID } = require('node:crypto');
const sinon = require('sinon');
const { expect } = require('chai');
const auth = require('../../../src/auth');
const db = require('../../../src/db');
const config = require('../../../src/config');
const router = require('../../../src/controllers/visit-payments');
const { merchant, reference } = require('@medic/transitions/src/lib/visit-payments');

describe('Visit payment API', () => {
  const secret = 'synthetic'.repeat(5);
  const account = 'acc_test';
  const visit = {
    _id: 'visit-1', type: 'data_record', form: 'visit', reported_date: 1234, fields: { payment_requested: 'yes' },
  };
  const sign = body => createHmac('sha256', secret).update(body).digest('hex');
  let server;
  let order;
  let link;
  let payment;
  const event = (state = 'paid', linkUpdates = {}, paymentUpdates = {}) => ({
    account_id: account,
    event: `payment_link.${state}`,
    payload: {
      payment_link: { entity: { ...link, status: state, ...linkUpdates } },
      payment: { entity: { ...payment, ...paymentUpdates } },
    },
  });

  const request = async (body, headers = {}) => {
    const url = `http://127.0.0.1:${server.address().port}/api/v1/visit-payments/`;
    const res = await fetch(url + (body ? 'webhook' : visit._id), {
      method: body ? 'POST' : 'GET', body,
      headers: { 'Content-Type': 'application/json', ...headers },
    });
    expect(res.headers.get('cache-control')).to.equal('no-store');
    return { status: res.status, data: await res.json() };
  };

  const submit = (snapshot, headers) => {
    const body = JSON.stringify(snapshot);
    return request(body, { 'X-Razorpay-Signature': sign(body), ...headers });
  };

  before(done => {
    server = express().use('/api/v1/visit-payments', router).listen(0, '127.0.0.1', done);
  });
  after(done => server.close(done));

  beforeEach(() => {
    sinon.stub(process, 'env').value({
      ...process.env, VISIT_PAYMENT_MODE: 'test', VISIT_PAYMENT_ACCOUNT_ID: account, RAZORPAY_WEBHOOK_SECRET: secret,
    });
    const ref = reference(merchant(), visit._id);
    link = { id: 'plink_1', reference_id: ref, amount: 3500, amount_paid: 3500, currency: 'INR', upi_link: false };
    payment = { id: 'pay_one', amount: 3500, currency: 'INR', status: 'captured', captured: true };
    order = {
      _id: `visit-payment:${ref}`, _rev: '1', type: 'visit_payment', mode: 'test', account_id: account,
      reference_id: ref, visit_id: visit._id, form: 'visit', link_id: link.id,
      amount: 3500, currency: 'INR', short_url: 'https://rzp.io/i/one', status: 'pending',
    };
    sinon.stub(auth, 'getUserCtx').resolves({ name: 'admin', roles: ['_admin'] });
    sinon.stub(config, 'get').withArgs('transitions').returns({
      visit_payment: { form: 'visit', from: 1234, amount_paise: 3500 },
    });
    sinon.stub(db.medic, 'get').resolves(visit);
    sinon.stub(db.sentinel, 'get').callsFake(id => {
      if (id !== order._id) {
        return Promise.reject({ status: 404 });
      }
      return Promise.resolve(structuredClone(order));
    });
    sinon.stub(db.sentinel, 'put').callsFake(doc => {
      if (doc._rev !== order._rev) {
        return Promise.reject({ status: 409 });
      }
      order = { ...doc, _rev: String(Number(doc._rev) + 1) };
      return Promise.resolve({ ok: true, id: order._id, rev: order._rev });
    });
  });
  afterEach(() => sinon.restore());

  it('disables both routes by default', async () => {
    delete process.env.VISIT_PAYMENT_MODE;
    expect((await request()).status).to.equal(404);
    expect((await submit(event())).status).to.equal(404);
    expect(db.sentinel.get).not.to.have.been.called;
  });

  it('restricts payment details to database administrators', async () => {
    auth.getUserCtx.rejects({ code: 401 });
    expect((await request()).status).to.equal(401);
    auth.getUserCtx.resolves({ name: 'user', roles: ['admin'] });
    expect((await request()).status).to.equal(403);
    expect(db.sentinel.get).not.to.have.been.called;
  });

  it('returns minimal details and withholds the link after consent is withdrawn', async () => {
    expect((await request()).data).to.deep.equal({
      status: 'pending', amount_paise: 3500, currency: 'INR', short_url: order.short_url,
    });
    db.medic.get.resolves({ ...visit, fields: {} });
    expect((await request()).data).not.to.have.property('short_url');
    order.account_id = 'other';
    expect((await request()).status).to.equal(404);
  });

  it('withholds corrupted checkout links even after a successful database read', async () => {
    for (const url of ['https://rzp.io/a?next=x', 'https://rzp.io/../a', 'https://rzp.io/a\n',
      'http://127.0.0.1:9090/pay/plink_1', 'https://rzp.io/' + 'x'.repeat(257), 'https://rzp.io@example.com/pay']) {
      order.short_url = url;
      expect((await request()).data).not.to.have.property('short_url');
    }
  });

  it('persists one revision under concurrent signed delivery through HTTP and PouchDB', async () => {
    const store = new PouchDB(randomUUID(), { adapter: 'memory' });
    try {
      const seed = { ...order };
      delete seed._rev;
      await store.put(seed);
      db.sentinel.get.callsFake(id => store.get(id));
      db.sentinel.put.callsFake(doc => store.put(doc));
      const results = await Promise.all(Array.from({ length: 6 }, () => submit(event())));
      expect(results.filter(r => r.data.applied)).to.have.length(1);
      expect(results.filter(r => r.data.applied === false && r.status === 200)).to.have.length(5);
      expect((await submit(event('cancelled'))).data.applied).to.equal(false);
      expect((await submit(event('paid', {}, { id: 'pay_two' }))).status).to.equal(409);
      expect((await submit({ ...event(), account_id: 'acc_other' })).status).to.equal(400);
      const saved = await store.get(order._id);
      expect(saved._rev).to.match(/^2-/);
      expect(saved).to.include({ payment_id: 'pay_one', status: 'paid' });
      expect(saved).not.to.have.property('short_url');
      expect((await request()).data.paid_at).to.equal(saved.paid_at);
    } finally {
      await store.destroy();
    }
  });

  it('authenticates raw bytes before parsing, without a CouchDB session', async () => {
    const raw = JSON.stringify(event(), null, 2);
    expect((await request(raw)).status).to.equal(401);
    expect((await request(raw, { 'X-Razorpay-Signature': sign(raw.trim() + ' ') })).status).to.equal(401);
    expect((await request('{', { 'X-Razorpay-Signature': sign('{') })).status).to.equal(400);
    expect((await request(raw, { 'Content-Type': 'text/plain' })).status).to.equal(415);
    expect((await request(raw, { 'Content-Encoding': 'gzip' })).status).to.equal(415);
    expect((await request(raw.padEnd(65537))).status).to.equal(413);
    expect(db.sentinel.get).not.to.have.been.called;
    expect((await request(raw, { 'X-Razorpay-Signature': sign(raw) })).status).to.equal(200);
    expect(auth.getUserCtx).not.to.have.been.called;
  });

  it('fails closed when the webhook secret is missing or too short', async () => {
    for (const key of ['', 'short']) {
      process.env.RAZORPAY_WEBHOOK_SECRET = key;
      expect((await submit(event())).status).to.equal(503);
    }
    expect(db.sentinel.get).not.to.have.been.called;
  });

  it('rejects invalid signed events before any order lookup', async () => {
    for (const input of [
      {}, { ...event(), account_id: 'other' }, { ...event(), event: 'payment.captured' },
      event('created'), event('paid', { reference_id: 'bad' }), event('paid', { amount_paid: 3200 }),
      event('paid', {}, { status: 'authorized' }), event('paid', {}, { captured: false }),
      event('paid', {}, { captured: 'false' }), event('paid', {}, { captured: undefined }),
      event('paid', { upi_link: true }), event('expired', { upi_link: 'true' }),
      event('paid', { accept_partial: true }),
      event('paid', {}, { amount: 3590 }), event('paid', {}, { currency: 'USD' }), event('paid', {}, { id: 'oops' }),
    ]) {
      expect((await submit(input)).status).to.equal(400);
    }
    expect(db.sentinel.get).not.to.have.been.called;
  });

  it('settles a signed live UPI payment only for the matching mode and link type', async () => {
    process.env.VISIT_PAYMENT_MODE = 'live';
    const ref = reference(merchant(), visit._id);
    order = { ...order, mode: 'live', _id: 'visit-payment:' + ref, reference_id: ref };
    link.reference_id = ref;
    expect((await submit(event())).status).to.equal(400);
    expect(db.sentinel.put).not.to.have.been.called;
    expect((await submit(event('paid', { upi_link: true }))).data.applied).to.equal(true);
    expect((await submit(event('paid', { upi_link: 'true' }))).data.applied).to.equal(false);
    expect(db.sentinel.put).to.have.been.calledOnce;
  });

  it('checks the saved account, mode, link, amount and currency before applying payment', async () => {
    const original = order;
    for (const mismatch of [
      { mode: 'live' }, { type: 'other' }, { status: 'void' }, { link_id: 'plink_2' },
      { account_id: 'other' }, { amount: 3499 }, { currency: 'USD' }, { reference_id: 'other' },
    ]) {
      order = { ...original, ...mismatch };
      expect((await submit(event())).status).to.equal(409);
    }
    expect((await submit(event('paid', { reference_id: 'a'.repeat(40) }))).status).to.equal(404);
    expect(db.sentinel.put).not.to.have.been.called;
  });

  it('records one capture even with concurrent deliveries, changed event headers and stale callbacks', async () => {
    const duplicate = await Promise.all([submit(event()), submit(event(), { 'X-Razorpay-Event-Id': 'retry' })]);
    expect(duplicate.map(r => r.data.applied).sort()).to.deep.equal([false, true]);
    expect((await submit(event('expired'))).data.applied).to.equal(false);
    expect((await submit(event('cancelled'))).data.applied).to.equal(false);
    expect((await submit(event('paid', {}, { id: 'pay_two' }))).status).to.equal(409);
    expect(order).to.include({ _rev: '2', status: 'paid', payment_id: 'pay_one' });
    expect(order).not.to.have.property('short_url');
    expect(order.paid_at).to.be.a('number');
    expect((await request()).data).to.deep.equal({
      status: 'paid', payment_id: 'pay_one', paid_at: order.paid_at, amount_paise: 3500, currency: 'INR',
    });
  });

  it('allows a verified capture to supersede a closure that arrived first', async () => {
    expect((await submit(event('cancelled'))).data.applied).to.equal(true);
    expect(order).not.to.have.property('short_url');
    expect((await submit(event('expired'))).data.applied).to.equal(false);
    expect((await submit(event())).data.applied).to.equal(true);
    expect(order.status).to.equal('paid');
  });

  it('acknowledges a retry after a committed write lost its response without posting twice', async () => {
    db.sentinel.put.onFirstCall().callsFake(doc => {
      order = { ...doc, _rev: '2' };
      return Promise.reject(new Error('connection lost after commit'));
    });
    expect((await submit(event())).status).to.equal(503);
    const paid = structuredClone(order);
    expect(paid).to.include({ status: 'paid', payment_id: 'pay_one' });
    expect(await submit(event())).to.deep.equal({ status: 200, data: { applied: false } });
    expect(order).to.deep.equal(paid);
    expect(db.sentinel.put).to.have.been.calledOnce;
  });

  it('does not acknowledge a payment that arrives before link persistence or while storage is down', async () => {
    order.status = 'queued';
    expect((await submit(event())).status).to.equal(503);
    order.status = 'pending';
    db.sentinel.put.onFirstCall().rejects(new Error('private'));
    expect(await submit(event())).to.deep.equal({ status: 503, data: { error: 'Service Unavailable' } });
    expect(order.status).to.equal('pending');
    expect((await submit(event())).data.applied).to.equal(true);
  });

  it('re-reads on every conflict and bounds retries', async () => {
    db.sentinel.put.rejects({ status: 409 });
    expect((await submit(event())).status).to.equal(503);
    expect(db.sentinel.get.callCount).to.equal(4);
    expect(order.status).to.equal('pending');
  });

  it('cannot acknowledge an unconfirmed capture and applies the retry exactly once', async () => {
    db.sentinel.put.onFirstCall().resolves({ ok: false });
    expect(await submit(event())).to.deep.equal({ status: 503, data: { error: 'Service Unavailable' } });
    expect(order.status).to.equal('pending');
    expect((await submit(event())).data.applied).to.equal(true);
    const saved = structuredClone(order);
    expect((await submit(event())).data.applied).to.equal(false);
    expect(order).to.deep.equal(saved);
    expect(db.sentinel.put.callCount).to.equal(2);
  });
});
