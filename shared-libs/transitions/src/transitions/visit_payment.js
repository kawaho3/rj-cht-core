const config = require('../config');
const db = require('../db');
const payments = require('../lib/visit-payments');

const rule = () => config.get('transitions')?.visit_payment;

module.exports = {
  name: 'visit_payment',
  asynchronousOnly: true,
  filter: change => Boolean(payments.merchant() && payments.eligible(change.doc, rule())),
  onMatch: async ({ doc }) => {
    const merchant = payments.merchant();
    const ref = payments.reference(merchant, doc._id);
    // The protected order is also the queue entry. A repeated change cannot reset a paid order.
    try {
      await payments.saveOrder(db.sentinel, {
        _id: payments.documentId(ref),
        type: 'visit_payment',
        mode: merchant.mode,
        account_id: merchant.account,
        reference_id: ref,
        visit_id: doc._id,
        form: doc.form,
        amount: rule().amount_paise,
        currency: 'INR',
        status: 'queued',
        attempts: 0,
        retry_at: Date.now(),
      });
    } catch (err) {
      if (err.status !== 409) {
        throw err;
      }
    }
    return false;
  },
};
