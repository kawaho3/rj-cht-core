const { usesUpi, matchesLinkOptions } = require('@medic/transitions/src/lib/visit-payments');

const endpoints = {
  sandbox: 'http://payment-sandbox:9090/v1/payment_links',
  test: 'https://api.razorpay.com/v1/payment_links',
  live: 'https://api.razorpay.com/v1/payment_links',
};

const credentials = mode => {
  const { RAZORPAY_KEY_ID: id, RAZORPAY_KEY_SECRET: secret } = process.env;
  if (Object.hasOwn(endpoints, mode) && id?.startsWith(`rzp_${mode}_`) && secret) {
    return 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64');
  }
};

const request = async (url, authorization, body) => {
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: authorization, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
  });
  if (!response.ok) {
    throw new Error('Payment provider request failed');
  }
  return response.json();
};

const validLink = (order, link) => {
  const url = order.mode === 'sandbox' ? /^http:\/\/127\.0\.0\.1:9090\/pay\// : /^https:\/\/rzp\.io\//;
  return typeof link?.id === 'string' && /^plink_[a-zA-Z0-9]+$/.test(link.id) &&
    link.reference_id === order.reference_id && link.amount === order.amount && link.currency === order.currency &&
    matchesLinkOptions(order.mode, link) &&
    typeof link.short_url === 'string' && url.test(link.short_url) &&
    ['created', 'paid', 'expired', 'cancelled'].includes(link.status);
};

// A POST may have succeeded even when the response or the subsequent CouchDB write was lost.
// Reconcile the unique reference before attempting another create.
const getOrCreate = async (order, authorization) => {
  const url = endpoints[order.mode];
  let link;
  if (order.attempts > 1) {
    const { payment_links: matches, count } = await request(`${url}?reference_id=${order.reference_id}`, authorization);
    if (!Array.isArray(matches) || matches.length > 1 || (count !== undefined && count !== matches.length) ||
        (matches.length && !matches[0])) {
      throw new Error('Ambiguous payment link lookup');
    }
    link = matches[0];
  }
  if (!link) {
    link = await request(url, authorization, {
      reference_id: order.reference_id,
      amount: order.amount,
      currency: order.currency,
      description: 'Payment',
      upi_link: usesUpi(order.mode),
      accept_partial: false,
      notify: { sms: false, email: false },
      reminder_enable: false,
    });
  }
  if (!validLink(order, link)) {
    throw new Error('Invalid payment link');
  }
  return link;
};

module.exports = { credentials, getOrCreate };
