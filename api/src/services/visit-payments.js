const { createHmac, timingSafeEqual } = require('node:crypto');
const payments = require('@medic/transitions/src/lib/visit-payments');
const config = require('../config');
const db = require('../db');
const { AuthenticationError, BadRequestError } = require('../errors');

const fail = code => {
  throw Object.assign(new Error('Payment cannot be processed'), { code });
};

const verify = (body, signature, merchant) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) {
    fail(503);
  }
  if (!Buffer.isBuffer(body) || !/^[a-f0-9]{64}$/i.test(signature) ||
      !timingSafeEqual(createHmac('sha256', secret).update(body).digest(), Buffer.from(signature, 'hex'))) {
    throw new AuthenticationError('Invalid payment signature');
  }

  let event;
  try {
    event = JSON.parse(body.toString('utf8'));
  } catch {
    throw new BadRequestError('Invalid JSON');
  }
  const link = event?.payload?.payment_link?.entity;
  const payment = event?.payload?.payment?.entity;
  if (event?.account_id !== merchant.account || !link || !payments.matchesLinkOptions(merchant.mode, link) ||
      typeof link.reference_id !== 'string' || !/^[a-f0-9]{40}$/.test(link.reference_id) ||
      !['paid', 'expired', 'cancelled'].includes(link.status) || event.event !== `payment_link.${link.status}`) {
    throw new BadRequestError('Invalid payment event');
  }
  if (link.status === 'paid' && (
    link.amount_paid !== link.amount || payment?.status !== 'captured' ||
    typeof payment.id !== 'string' || !/^pay_[A-Za-z0-9]+$/.test(payment.id) ||
    payment.amount !== link.amount || payment.currency !== link.currency || payment.captured !== true
  )) {
    throw new BadRequestError('Missing or mismatched capture');
  }
  return { link, payment };
};

const reconcile = async (body, signature, merchant) => {
  const { link, payment } = verify(body, signature, merchant);
  for (let attempt = 0; attempt < 4; attempt++) {
    const order = await db.sentinel.get(payments.documentId(link.reference_id));
    // A callback can beat the worker's final write. Ask the provider to retry.
    if (order.status === 'queued') {
      fail(503);
    }
    if (order.type !== 'visit_payment' || order.account_id !== merchant.account || order.mode !== merchant.mode ||
        order.reference_id !== link.reference_id || order.link_id !== link.id || !order.link_id ||
        order.amount !== link.amount || order.currency !== link.currency || order.status === 'void') {
      fail(409);
    }

    // The captured payment and the paid state are one write. Never undo a capture on late delivery.
    if (order.status === 'paid') {
      if (link.status === 'paid' && payment.id !== order.payment_id) {
        fail(409);
      }
      return false;
    }
    if (link.status !== 'paid' && order.status !== 'pending') {
      return false;
    }
    order.status = link.status;
    delete order.short_url;
    if (link.status === 'paid') {
      order.payment_id = payment.id;
      order.paid_at = Date.now();
    }
    try {
      await payments.saveOrder(db.sentinel, order);
      return true;
    } catch (err) {
      if (err.status !== 409) {
        throw err;
      }
    }
  }
  fail(503);
};

const get = async (visitId, merchant) => {
  const ref = payments.reference(merchant, visitId);
  const order = await db.sentinel.get(payments.documentId(ref));
  if (order.type !== 'visit_payment' || order.visit_id !== visitId ||
      order.account_id !== merchant.account || order.mode !== merchant.mode) {
    fail(404);
  }
  const result = { status: order.status, amount_paise: order.amount, currency: order.currency };
  if (order.status === 'pending' && payments.validCheckout(order.mode, order.short_url)) {
    const doc = await db.medic.get(visitId);
    if (payments.matchesVisit(order, doc, config.get('transitions')?.visit_payment)) {
      result.short_url = order.short_url;
    }
  } else if (order.status === 'paid') {
    result.payment_id = order.payment_id;
    result.paid_at = order.paid_at;
  }
  return result;
};

module.exports = { reconcile, get };
