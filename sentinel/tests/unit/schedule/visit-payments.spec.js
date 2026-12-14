const { expect } = require('chai');
const sinon = require('sinon');
const logger = require('@medic/logger');
const db = require('../../../src/db');
const config = require('../../../src/config');
const worker = require('../../../src/schedule/visit-payments');

describe('Visit payment worker', () => {
  const visit = {
    _id: 'test-visit', form: 'consultation', type: 'data_record', reported_date: 100,
    fields: { payment_requested: 'yes', phone: 'private', amount: 1 },
  };
  const rule = { form: visit.form, from: 100, amount_paise: 2700 };
  const order = {
    _id: 'visit-payment:abc', _rev: '1', status: 'queued', attempts: 0,
    reference_id: 'abc', visit_id: visit._id, form: visit.form, amount: 2700, currency: 'INR', mode: 'test',
  };
  const link = {
    id: 'plink_1', status: 'created', reference_id: 'abc', amount: 2700, currency: 'INR', short_url: 'https://rzp.io/i/test',
  };
  const url = 'https://api.razorpay.com/v1/payment_links';
  const response = data => ({ ok: true, json: () => Promise.resolve(data) });
  const queue = (...docs) => db.sentinel.query.resolves({ rows: docs.map(doc => ({ doc: structuredClone(doc) })) });
  let saved;
  beforeEach(() => {
    sinon.stub(process, 'env').value({
      ...process.env, VISIT_PAYMENT_MODE: 'test', VISIT_PAYMENT_ACCOUNT_ID: 'acc_test',
      RAZORPAY_KEY_ID: 'rzp_test_synthetic', RAZORPAY_KEY_SECRET: 'fake',
    });
    sinon.stub(config, 'get').withArgs('transitions').returns({ visit_payment: rule });
    sinon.stub(logger, 'warn');
    sinon.stub(db.medic, 'get').resolves(visit);
    sinon.stub(db.sentinel, 'query');
    queue(order);
    saved = [];
    sinon.stub(db.sentinel, 'put').callsFake(doc => {
      saved.push(structuredClone(doc));
      return Promise.resolve({ rev: String(saved.length + 1) });
    });
    sinon.stub(global, 'fetch').resolves(response(link));
  });
  afterEach(() => sinon.restore());

  it('does not access the queue when disabled, unconfigured or given a key for another mode', async () => {
    process.env.VISIT_PAYMENT_MODE = 'live';
    await worker.execute();
    delete process.env.VISIT_PAYMENT_MODE;
    await worker.execute();
    process.env.VISIT_PAYMENT_MODE = 'test';
    delete process.env.RAZORPAY_KEY_SECRET;
    await worker.execute();
    expect(db.sentinel.query).not.to.have.been.called;
    expect(fetch).not.to.have.been.called;
  });

  it('claims a bounded batch and sends only fixed-price UPI fields to the provider', async () => {
    sinon.stub(Date, 'now').returns(12345);
    await worker.execute();
    expect(db.sentinel.query).to.have.been.calledOnceWithExactly('sentinel/queued_visit_payments', {
      startkey: ['test', 'acc_test'], endkey: ['test', 'acc_test', 12345], include_docs: true, limit: 25,
    });
    expect(saved[0]).to.include({ _rev: '1', status: 'queued', attempts: 1, retry_at: 312345 });
    const [endpoint, options] = fetch.firstCall.args;
    expect(endpoint).to.equal(url);
    expect(options).to.include({ method: 'POST', redirect: 'error' });
    const authorization = 'Basic ' + Buffer.from('rzp_test_synthetic:fake').toString('base64');
    expect(options.headers.Authorization).to.equal(authorization);
    expect(JSON.parse(options.body)).to.deep.equal({
      amount: 2700, currency: 'INR', reference_id: 'abc', description: 'Payment', upi_link: true,
      accept_partial: false, notify: { email: false, sms: false }, reminder_enable: false,
    });
    expect(saved[1]).to.include({ status: 'pending', _rev: '2', short_url: link.short_url, link_id: link.id });
    expect(saved[1]).not.to.have.property('retry_at');
  });

  it('never sends after losing a claim, withdrawal, deletion or a configuration change', async () => {
    queue(order, order, order, order);
    db.sentinel.put.onFirstCall().rejects({ status: 409 });
    db.medic.get.onFirstCall().resolves({ ...visit, fields: {} });
    db.medic.get.onSecondCall().rejects({ status: 404 });
    db.medic.get.onThirdCall().resolves({ ...visit, form: 'other' });
    await worker.execute();
    expect(fetch).not.to.have.been.called;
    expect(saved.filter(doc => doc.status === 'void')).to.have.length(3);
    expect(logger.warn).not.to.have.been.called;
  });

  it('recovers the existing link after losing the final write instead of issuing another POST', async () => {
    db.sentinel.put.onSecondCall().rejects(new Error('database offline'));
    await worker.execute();
    expect(saved).to.have.length(1);
    queue({ ...saved[0], _rev: '2' });
    fetch.resolves(response({ count: 1, payment_links: [link] }));
    await worker.execute();
    expect(fetch.callCount).to.equal(2);
    expect(fetch.secondCall.args[0]).to.equal(url + '?reference_id=abc');
    expect(fetch.secondCall.args[1].method).to.equal('GET');
    expect(saved.at(-1)).to.include({ link_id: link.id, status: 'pending', attempts: 2 });
  });

  it('only retries creation after a confirmed empty lookup', async () => {
    queue({ ...order, attempts: 1 });
    fetch.onFirstCall().resolves(response({ count: 0, payment_links: [] }));
    await worker.execute();
    expect(fetch.getCalls().map(c => c.args[1].method)).to.deep.equal(['GET', 'POST']);
    expect(saved[1].short_url).to.equal(link.short_url);
  });

  it('supports lists without a count and rejects inconsistent or incompatible matches without posting', async () => {
    const retry = { ...order, attempts: 1 };
    queue(retry, retry, retry, retry, retry);
    fetch.onFirstCall().resolves(response({ payment_links: [link] }));
    fetch.onSecondCall().resolves(response({ count: 1, payment_links: [] }));
    fetch.onThirdCall().resolves(response({ payment_links: [null] }));
    fetch.onCall(3).resolves(response({ payment_links: [{ ...link, upi_link: false }] }));
    fetch.onCall(4).resolves(response({ payment_links: [{ ...link, accept_partial: true }] }));
    await worker.execute();
    expect(fetch.getCalls().map(c => c.args[1].method)).to.deep.equal(Array(5).fill('GET'));
    expect(saved.filter(doc => doc.status === 'pending')).to.have.length(1);
    expect(logger.warn.callCount).to.equal(4);
  });

  it('hides closed links and waits for a signed event before recognizing payment', async () => {
    for (const status of ['cancelled', 'expired', 'paid']) {
      queue({ ...order, attempts: 2 });
      fetch.resolves(response({ count: 1, payment_links: [{ ...link, status }] }));
      await worker.execute();
      expect(saved.at(-1).status).to.equal(status === 'paid' ? 'pending' : status);
      expect(saved.at(-1)).not.to.have.property('short_url');
    }
  });

  it('defers malformed responses, unavailable visits and timeouts without logging sensitive values', async () => {
    queue(order, order, order, order, order, { ...order, attempts: 1 });
    db.medic.get.onFirstCall().rejects(new Error('private'));
    fetch.onFirstCall().resolves({ ok: false });
    fetch.onSecondCall().rejects(new Error('private'));
    fetch.onThirdCall().resolves(response({ ...link, amount: 1 }));
    fetch.onCall(3).resolves(response({ ...link, short_url: 'https://elsewhere.invalid' }));
    fetch.onCall(4).resolves(response({ count: 2, payment_links: [link, link] }));
    await worker.execute();
    expect(saved).to.have.length(6);
    expect(saved.every(doc => doc.status === 'queued')).to.equal(true);
    expect(logger.warn.callCount).to.equal(6);
    expect(JSON.stringify(logger.warn.args)).not.to.include('private');
  });

  it('keeps the synthetic merchant on its local endpoint', async () => {
    process.env.VISIT_PAYMENT_MODE = 'sandbox';
    process.env.RAZORPAY_KEY_ID = 'rzp_sandbox_demo';
    queue({ ...order, mode: 'sandbox' });
    fetch.resolves(response({ ...link, short_url: 'http://127.0.0.1:9090/pay/plink_1' }));
    await worker.execute();
    expect(fetch.firstCall.args[0]).to.equal('http://payment-sandbox:9090/v1/payment_links');
    expect(saved[1].link_id).to.equal(link.id);
  });
});
