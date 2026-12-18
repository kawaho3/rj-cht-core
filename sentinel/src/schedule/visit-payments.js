const logger = require('@medic/logger');
const payments = require('@medic/transitions/src/lib/visit-payments');
const config = require('../config');
const db = require('../db');
const provider = require('../lib/razorpay');

const BATCH_SIZE = 25;
const FIVE_MINUTES = 5 * 60 * 1000;

const processOrder = async (order, authorization) => {
  // Only the writer that acquired this revision may contact the provider.
  order.attempts++;
  order.retry_at = Date.now() + FIVE_MINUTES * Math.min(2 ** (order.attempts - 1), 12);
  const { rev } = await payments.saveOrder(db.sentinel, order);
  order._rev = rev;

  const visit = await db.medic.get(order.visit_id).catch(err => {
    if (err.status !== 404) {
      throw err;
    }
  });
  const rule = config.get('transitions')?.visit_payment;
  if (!payments.matchesVisit(order, visit, rule)) {
    order.status = 'void';
  } else {
    const link = await provider.getOrCreate(order, authorization);
    order.link_id = link.id;
    // Only a signed webhook can record a payment, including on recovery.
    order.status = ['expired', 'cancelled'].includes(link.status) ? link.status : 'pending';
    if (link.status === 'created') {
      order.short_url = link.short_url;
    }
  }
  delete order.retry_at;
  await payments.saveOrder(db.sentinel, order);
};

const execute = async () => {
  const merchant = payments.merchant();
  const authorization = merchant && provider.credentials(merchant.mode);
  if (!authorization) {
    return;
  }
  const prefix = [merchant.mode, merchant.account];
  const now = Date.now();
  const { rows } = await db.sentinel.query('sentinel/queued_visit_payments', {
    startkey: prefix,
    endkey: [...prefix, now],
    include_docs: true,
    limit: BATCH_SIZE,
  });
  for (const { doc } of rows) {
    // include_docs can return a newer revision than the indexed row, including another worker's claim.
    if (doc?.mode !== merchant.mode || doc.account_id !== merchant.account || doc.status !== 'queued' ||
        !Number.isSafeInteger(doc.retry_at) || doc.retry_at > now) {
      continue;
    }
    try {
      await processOrder(doc, authorization);
    } catch (err) {
      if (err.status !== 409) {
        // Do not log credentials, visit identifiers, provider responses or payment URLs.
        logger.warn('Visit payment processing failed. The queued order will be retried.');
      }
    }
  }
};

module.exports = { execute };
