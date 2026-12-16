const { expect } = require('chai');
const { matchesLinkOptions, reference } = require('../../../src/lib/visit-payments');

describe('Visit payment link options', () => {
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
