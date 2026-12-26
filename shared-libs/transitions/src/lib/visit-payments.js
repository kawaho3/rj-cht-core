const { createHash } = require('node:crypto');

const merchant = () => {
  const { VISIT_PAYMENT_MODE: mode, VISIT_PAYMENT_ACCOUNT_ID: account } = process.env;
  if (['sandbox', 'test', 'live'].includes(mode) && /^acc_[A-Za-z0-9]+$/.test(account)) {
    return { mode, account };
  }
};

// Razorpay reference IDs are at most 40 characters. Never send a report ID or patient fields.
const reference = ({ mode, account }, visitId) => createHash('sha256')
  .update(JSON.stringify([mode, account, visitId]))
  .digest('hex')
  .slice(0, 40);

const documentId = ref => `visit-payment:${ref}`;

// Only a fresh CouchDB receipt for this exact order proves the write was accepted.
const saveOrder = async (database, order) => {
  const receipt = await database.put(order);
  if (receipt?.ok !== true || receipt.id !== order._id || typeof receipt.rev !== 'string' ||
      !receipt.rev.trim() || receipt.rev === order._rev) {
    throw new Error('Unconfirmed payment write');
  }
  return receipt;
};

// Razorpay Test Mode supports Standard links only. The local sandbox exercises the live UPI contract.
const usesUpi = mode => mode === 'live' || mode === 'sandbox';

// A Standard create response can omit upi_link. UPI responses may encode it as the string "true".
const matchesLinkOptions = (mode, { upi_link = false, accept_partial = false }) => {
  const upi = usesUpi(mode);
  return (upi_link === upi || upi_link === String(upi)) && (accept_partial === false || accept_partial === 'false');
};

const validCheckout = (mode, url) => {
  if (typeof url !== 'string' || url.length > 256 || /\s/.test(url)) {
    return false;
  }
  if (mode === 'sandbox') {
    return /^http:\/\/127\.0\.0\.1:9090\/pay\/plink_[a-zA-Z0-9]+$/.test(url);
  }
  return ['test', 'live'].includes(mode) && /^https:\/\/rzp\.io\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+$/.test(url);
};

const eligible = (doc, rule) => Boolean(
  rule && !rule.disable && typeof rule.form === 'string' && rule.form &&
  Number.isSafeInteger(rule.amount_paise) && rule.amount_paise >= 100 &&
  Number.isSafeInteger(rule.from) && rule.from > 0 &&
  doc?.type === 'data_record' && !doc._deleted && doc.form === rule.form &&
  Number.isSafeInteger(doc.reported_date) && doc.reported_date >= rule.from &&
  (!doc.errors || (Array.isArray(doc.errors) && !doc.errors.length)) &&
  doc.fields?.payment_requested === 'yes'
);

const matchesVisit = (order, doc, rule) => eligible(doc, rule) && order.visit_id === doc._id &&
  order.form === doc.form && order.amount === rule.amount_paise;

module.exports = {
  validCheckout, merchant, reference, documentId, eligible, matchesVisit, usesUpi, matchesLinkOptions, saveOrder,
};
