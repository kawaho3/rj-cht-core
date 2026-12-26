const { expect } = require('chai');
const {
  matchesLinkOptions, matchesVisit, reference, saveOrder, validCheckout
} = require('../../../src/lib/visit-payments');

describe('Visit payment link options', () => {
  it('only accepts the mode-specific checkout origin, complete path and bounded length', () => {
    const local = 'http://127.0.0.1:9090/pay/plink_A2';
    const remote = 'https://rzp.io/i/sample_1-2';
    expect(validCheckout('sandbox', local)).to.equal(true);
    expect(validCheckout('sandbox', local + '/extra')).to.equal(false);
    expect(validCheckout('sandbox', remote)).to.equal(false);
    expect(validCheckout('unknown', remote)).to.equal(false);
    for (const mode of ['test', 'live']) {
      expect(validCheckout(mode, remote)).to.equal(true);
      expect(validCheckout(mode, remote.padEnd(256, 'x'))).to.equal(true);
      for (const url of [undefined, {}, local, remote + '\n', remote + '?next=x', remote.padEnd(257, 'x'),
        remote + '/..', remote + '//pay', 'https://rzp.io@example.com/pay']) {
        expect(validCheckout(mode, url)).to.equal(false);
      }
    }
  });

  it('rechecks consent, visit identity, validation errors and the effective price at checkout', () => {
    const order = { visit_id: 'one', form: 'visit', amount: 100 };
    const rule = { form: 'visit', amount_paise: 100, from: 123 };
    const visit = {
      _id: 'one', form: 'visit', type: 'data_record', reported_date: 123, fields: { payment_requested: 'yes' }
    };
    expect(matchesVisit(order, visit, rule)).to.equal(true);
    expect(matchesVisit(order, { ...visit, errors: [] }, rule)).to.equal(true);
    expect(matchesVisit(order, null, rule)).to.equal(false);
    expect(matchesVisit(order, visit, null)).to.equal(false);
    for (const change of [{ visit_id: 'two' }, { form: 'other' }, { amount: 101 }]) {
      expect(matchesVisit({ ...order, ...change }, visit, rule)).to.equal(false);
    }
    for (const change of [{ errors: {} }, { errors: ['invalid'] }, { fields: null }, { _deleted: true },
      { reported_date: 122 }, { type: 'person' }, { reported_date: 123.5 }, { fields: { payment_requested: 'no' } }]) {
      expect(matchesVisit(order, { ...visit, ...change }, rule)).to.equal(false);
    }
  });

  it('requires the exact order and a new nonempty database revision', async () => {
    const order = { _id: 'visit-payment:one', _rev: '1-original' };
    const receipt = { ok: true, id: order._id, rev: '2-next' };
    const save = response => saveOrder({ put: () => Promise.resolve(response) }, order);
    expect(await save(receipt)).to.deep.equal(receipt);
    for (const result of [undefined, { ...receipt, id: 'another' }, { ...receipt, rev: ' ' },
      { ...receipt, rev: order._rev }, { ...receipt, ok: false }]) {
      await expect(save(result)).to.be.rejectedWith('Unconfirmed payment write');
    }
  });

  it('accepts Standard create and lookup responses in Test Mode only', () => {
    for (const response of [{}, { upi_link: false }, { upi_link: 'false', accept_partial: 'false' }]) {
      expect(matchesLinkOptions('test', response)).to.equal(true);
      expect(matchesLinkOptions('live', response)).to.equal(false);
      expect(matchesLinkOptions('sandbox', response)).to.equal(false);
    }
  });

  it('requires UPI in the local sandbox and live mode', () => {
    for (const upi_link of [true, 'true']) {
      const response = { upi_link, accept_partial: false };
      expect(matchesLinkOptions('test', response)).to.equal(false);
      expect(matchesLinkOptions('live', response)).to.equal(true);
      expect(matchesLinkOptions('sandbox', response)).to.equal(true);
    }
  });

  it('rejects partial payments and invalid flags across modes', () => {
    for (const mode of ['test', 'live', 'sandbox']) {
      for (const accept_partial of [true, 'true', 0, null]) {
        expect(matchesLinkOptions(mode, { upi_link: mode !== 'test', accept_partial })).to.equal(false);
      }
      for (const upi_link of [null, 0, 1, 'yes']) {
        expect(matchesLinkOptions(mode, { upi_link })).to.equal(false);
      }
    }
  });

  it('keeps test, live and sandbox references separate for the same merchant and visit', () => {
    const refs = ['test', 'live', 'sandbox'].map(mode => reference({ mode, account: 'acc_one' }, 'visit-1'));
    expect(new Set(refs).size).to.equal(3);
  });
});
