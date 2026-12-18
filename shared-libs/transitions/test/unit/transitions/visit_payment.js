const { expect } = require('chai');
const sinon = require('sinon');
const db = require('../../../src/db');
const config = require('../../../src/config');
const transition = require('../../../src/transitions/visit_payment');
const { matchesVisit } = require('../../../src/lib/visit-payments');

describe('visit_payment transition', () => {
  const doc = {
    _id: 'visit-1', type: 'data_record', form: 'visit', reported_date: 1234,
    fields: { payment_requested: 'yes', amount: 1000000, name: 'Sensitive' },
  };
  const rule = { form: 'visit', from: 1234, amount_paise: 25000 };
  const filter = data => transition.filter({ doc: { ...doc, ...data } });

  beforeEach(() => {
    sinon.stub(process, 'env').value({
      ...process.env, VISIT_PAYMENT_MODE: 'sandbox', VISIT_PAYMENT_ACCOUNT_ID: 'acc_test',
    });
    config.init({ get: sinon.stub().withArgs('transitions').returns({ visit_payment: rule }) });
    sinon.stub(db.sentinel, 'put').callsFake(order => Promise.resolve({ ok: true, id: order._id, rev: '1-new' }));
  });

  afterEach(() => sinon.restore());

  it('requires explicit merchant, activation date, fee, form, consent and a valid report', () => {
    expect(filter({ errors: [] })).to.equal(true);
    for (const change of [
      { form: 'other' }, { type: 'person' }, { _deleted: true }, { errors: ['invalid'] },
      { reported_date: 1233 }, { reported_date: '1234' }, { fields: {} }, { fields: { payment_requested: 'no' } },
    ]) {
      expect(filter(change)).to.equal(false);
    }
    for (const invalid of [
      null, { disable: true }, { from: 0 }, { amount_paise: '100' }, { amount_paise: 99 },
    ]) {
      config.init({ get: () => ({ visit_payment: invalid && { ...rule, ...invalid } }) });
      expect(filter()).to.equal(false);
    }
    config.init({ get: () => ({ visit_payment: rule }) });
    delete process.env.VISIT_PAYMENT_MODE;
    expect(filter()).to.equal(false);
    process.env.VISIT_PAYMENT_MODE = 'live';
    delete process.env.VISIT_PAYMENT_ACCOUNT_ID;
    expect(filter()).to.equal(false);
  });

  it('creates one protected server-priced order per visit and merchant without editing the report', async () => {
    const original = structuredClone(doc);
    expect(await transition.onMatch({ doc })).to.equal(false);
    const [order] = db.sentinel.put.firstCall.args;
    expect(order.reference_id).to.match(/^[a-f0-9]{40}$/);
    expect(order).to.deep.include({
      _id: 'visit-payment:' + order.reference_id, status: 'queued', visit_id: doc._id, amount: rule.amount_paise,
      currency: 'INR', attempts: 0, form: doc.form, account_id: 'acc_test',
    });
    expect(order).not.to.have.property('fields');
    expect(matchesVisit(order, doc, rule)).to.equal(true);
    expect(matchesVisit(order, doc, { ...rule, amount_paise: 15000 })).to.equal(false);
    expect(matchesVisit(order, { ...doc, _id: 'other' }, rule)).to.equal(false);
    db.sentinel.put.rejects({ status: 409 });
    expect(await transition.onMatch({ doc })).to.equal(false);
    expect(db.sentinel.put.secondCall.args[0]._id).to.equal(order._id);
    process.env.VISIT_PAYMENT_ACCOUNT_ID = 'acc_other';
    await transition.onMatch({ doc });
    expect(db.sentinel.put.thirdCall.args[0]._id).not.to.equal(order._id);
    expect(doc).to.deep.equal(original);
  });

  it('propagates storage failures other than an existing order', async () => {
    db.sentinel.put.resolves({ ok: true });
    await expect(transition.onMatch({ doc })).to.be.rejectedWith('Unconfirmed payment write');
    db.sentinel.put.rejects(new Error('unavailable'));
    await expect(transition.onMatch({ doc })).to.be.rejectedWith('unavailable');
  });
});
