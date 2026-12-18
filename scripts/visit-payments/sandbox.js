// Disposable local merchant for integration tests. No real provider requests or charges.
const assert = require('node:assert/strict');
const { createHmac, randomBytes } = require('node:crypto');
const { createServer } = require('node:http');
const { json } = require('node:stream/consumers');

const { VISIT_PAYMENT_MODE, VISIT_PAYMENT_ACCOUNT_ID, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET,
  RAZORPAY_WEBHOOK_SECRET } = process.env;
assert.equal(VISIT_PAYMENT_MODE, 'sandbox');
assert.match(RAZORPAY_KEY_ID, /^rzp_sandbox_/);
const authorization = 'Basic ' + Buffer.from(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`).toString('base64');
const links = new Map();
const id = prefix => prefix + randomBytes(10).toString('hex');

const deliver = async link => {
  if (!link.payment) {
    link.status = 'paid';
    link.amount_paid = link.amount;
    link.payment = { id: id('pay_'), status: 'captured', captured: true, amount: link.amount, currency: link.currency };
  }
  const { payment, ...entity } = link;
  const body = JSON.stringify({
    account_id: VISIT_PAYMENT_ACCOUNT_ID, event: 'payment_link.paid',
    payload: { payment_link: { entity }, payment: { entity: payment } },
  });
  const response = await fetch('http://api:5988/api/v1/visit-payments/webhook', {
    method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: {
      'Content-Type': 'application/json',
      'X-Razorpay-Signature': createHmac('sha256', RAZORPAY_WEBHOOK_SECRET).update(body).digest('hex'),
    },
  });
  assert.equal(response.status, 200);
  return response.json();
};

createServer(async (req, res) => {
  const send = (status, result) => res.writeHead(status, { 'Content-Type': 'application/json' })
    .end(JSON.stringify(result));
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/v1/payment_links') {
      if (req.headers.authorization !== authorization) {
        return send(401);
      }
      if (req.method === 'GET') {
        const match = links.get(url.searchParams.get('reference_id'));
        return send(200, { count: match ? 1 : 0, payment_links: match ? [match] : [] });
      }
      assert.equal(req.method, 'POST');
      assert.ok(Number(req.headers['content-length']) <= 1024);
      const request = await json(req);
      const { reference_id, amount, currency } = request;
      assert.match(reference_id, /^[a-f0-9]{40}$/);
      // Fail if any extra visit data reaches the provider.
      assert.deepEqual(request, {
        reference_id, amount: 12500, currency: 'INR', description: 'Payment', upi_link: true,
        accept_partial: false, notify: { sms: false, email: false }, reminder_enable: false,
      });
      if (links.has(reference_id)) {
        return send(400);
      }
      const linkId = id('plink_');
      const link = {
        id: linkId, reference_id, amount, currency, status: 'created', upi_link: true, accept_partial: false,
        short_url: 'http://127.0.0.1:9090/pay/' + linkId,
      };
      links.set(reference_id, link);
      return send(200, link);
    }

    const link = [...links.values()].find(item => url.pathname === '/pay/' + item.id);
    if (!link) {
      return send(404);
    }
    if (req.method === 'GET') {
      return res.writeHead(200, { 'Content-Type': 'text/html' })
        .end('<form method="post"><button>Simulate INR 125 UPI payment</button></form>');
    }
    assert.equal(req.method, 'POST');
    return send(200, await deliver(link));
  } catch {
    return send(400);
  }
}).listen(9090);
