// Run from the repository root. Always use a new project, credentials and synthetic data.
const assert = require('node:assert/strict');
const { createHmac, randomBytes } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { parseArgs } = require('node:util');

const { values } = parseArgs({ options: { 'no-build': { type: 'boolean' }, override: { type: 'string' } } });
const random = () => randomBytes(24).toString('hex');
const project = 'visit-payment-' + random().slice(0, 10);
const env = {
  ...process.env, COUCHDB_USER: 'admin', COUCHDB_PASSWORD: random(), COUCHDB_SECRET: random(),
  VISIT_PAYMENT_MODE: 'sandbox', VISIT_PAYMENT_ACCOUNT_ID: 'acc_' + random().slice(0, 12),
  RAZORPAY_KEY_ID: 'rzp_sandbox_' + random(), RAZORPAY_KEY_SECRET: random(), RAZORPAY_WEBHOOK_SECRET: random(),
};
const compose = (...args) => execFileSync('docker', [
  'compose', '-p', project, '--env-file', '.env.example', '-f', 'docker-compose.local.yml',
  ...(values.override ? ['-f', values.override] : []), '-f', 'scripts/visit-payments/sandbox.yml', ...args,
], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 32 * 1024 * 1024 });

const base = 'http://127.0.0.1:8080';
const path = '/api/v1/visit-payments/';
const request = async (endpoint, data) => {
  const response = await fetch(base + endpoint, {
    method: data ? 'PUT' : 'GET', body: JSON.stringify(data), signal: AbortSignal.timeout(10000), redirect: 'error',
    headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' +
      Buffer.from('admin:' + env.COUCHDB_PASSWORD).toString('base64') },
  });
  assert.ok(response.ok || (!data && response.status === 404), endpoint + ' returned ' + response.status);
  return response.ok ? response.json() : undefined;
};

const waitFor = async (description, check) => {
  for (let attempt = 0; attempt < 45; attempt++) {
    const result = await check();
    if (result) {
      return result;
    }
    await delay(1000);
  }
  assert.fail('Timed out waiting for ' + description);
};

// Compose waits for the API container, but nginx can still be generating its certificate.
// Probe the public route before issuing any writes. Never retry a checkout or settings update here.
const ready = async () => {
  try {
    const response = await fetch(base + '/api/v2/monitoring', {
      headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(2000), redirect: 'error',
    });
    if (!response.ok) {
      await response.body?.cancel();
      return false;
    }
    return (await response.json()).version?.couchdb;
  } catch {
    return false;
  }
};

const ledger = endpoint => {
  const query = 'curl -sS -u "$COUCHDB_USER:$COUCHDB_PASSWORD" "http://127.0.0.1:5984/medic-sentinel/$1"';
  return JSON.parse(compose('exec', '-T', 'couchdb', 'sh', '-ec', query, 'sh', endpoint));
};

const deliverLateExpiry = async order => {
  const entity = {
    id: order.link_id, amount: order.amount, currency: 'INR', reference_id: order.reference_id, status: 'expired',
    upi_link: true, accept_partial: false,
  };
  const body = JSON.stringify({
    account_id: env.VISIT_PAYMENT_ACCOUNT_ID, event: 'payment_link.expired', payload: { payment_link: { entity } },
  });
  const response = await fetch(base + path + 'webhook', {
    method: 'POST', body, signal: AbortSignal.timeout(10000),
    headers: {
      'Content-Type': 'application/json',
      'X-Razorpay-Signature': createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET).update(body).digest('hex'),
    },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { applied: false });
};

const test = async () => {
  const rule = { form: 'test_visit', from: Date.now() - 1000, amount_paise: 12500 };
  assert.ok((await request('/api/v1/settings', { transitions: { visit_payment: rule } })).success);
  await waitFor('Sentinel settings', () => {
    const logs = compose('logs', 'sentinel');
    return logs.includes('Loading transition "visit_payment"') && logs.includes('Task visitPayments completed');
  });
  const submit = (id, consent) => request('/medic/' + id, {
    _id: id, type: 'data_record', content_type: 'xml', form: rule.form, reported_date: Date.now(),
    fields: { payment_requested: consent, amount: 1, patient_name: 'Synthetic' },
  });
  await submit('declined', 'no');
  await submit('eligible', 'yes');
  const status = () => request(path + 'eligible');
  const order = await waitFor('queued order', status);
  assert.equal(await request(path + 'declined'), undefined);
  assert.equal((await fetch(base + path + 'eligible')).status, 401);
  if (order.status === 'queued') {
    // Use Sentinel's normal scheduling hook without waiting five minutes.
    const trigger = `for proc in /proc/[0-9]*; do
      if read -r name < "$proc/comm" && [ "$name" = node ]; then
        kill -USR2 "\${proc##*/}"
        exit
      fi
    done
    exit 1`;
    compose('exec', '-T', 'sentinel', 'bash', '-ec', trigger);
  }
  const pending = await waitFor('link', async () => {
    const result = await status();
    return result?.status === 'pending' && result;
  });
  assert.equal(pending.amount_paise, 12500);
  assert.equal(pending.currency, 'INR');
  assert.match(pending.short_url, /^http:\/\/127\.0\.0\.1:9090\/pay\/plink_[a-f0-9]+$/);
  assert.match(await (await fetch(pending.short_url)).text(), /Simulate INR 125 UPI payment/);
  const invalid = await fetch(base + path + 'webhook', {
    method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': '0'.repeat(64) },
  });
  assert.equal(invalid.status, 401);
  assert.deepEqual(await status(), pending);
  console.log('INR 125 UPI link created. Declined visit excluded. Anonymous read and forged event rejected.');

  const checkout = async () => {
    const response = await fetch(pending.short_url, { method: 'POST', signal: AbortSignal.timeout(15000) });
    assert.equal(response.status, 200);
    return (await response.json()).applied;
  };
  assert.deepEqual((await Promise.all([checkout(), checkout()])).sort(), [false, true]);
  const paid = await status();
  assert.equal(paid.status, 'paid');
  assert.match(paid.payment_id, /^pay_[a-f0-9]+$/);
  assert.ok(paid.paid_at && !paid.short_url);
  assert.equal(await checkout(), false);
  const visit = await request('/medic/eligible');
  await request('/medic/eligible', { ...visit, edited: true });
  // Sentinel processes one change at a time. Wait for a later report to pass through the feed.
  await submit('barrier', 'no');
  await waitFor('visit edit processing', () => ledger('barrier-info').transitions);

  const records = ledger('_all_docs?startkey=%22visit-payment%3A%22&endkey=%22visit-payment%3B%22&include_docs=true');
  assert.equal(records.rows.length, 1);
  const saved = records.rows[0].doc;
  assert.equal(saved.payment_id, paid.payment_id);
  assert.equal(saved.attempts, 1);
  assert.match(saved._rev, /^4-/); // queued, claimed, linked, paid
  await deliverLateExpiry(saved);
  assert.deepEqual(await status(), paid);
  assert.equal(ledger(saved._id)._rev, saved._rev);
  console.log('Concurrent deliveries, replay, visit edit and late expiry left one record with one capture write.');
};

const run = async () => {
  try {
    compose('up', '-d', values['no-build'] ? '--no-build' : '--build', '--wait', '--wait-timeout', '240');
    await waitFor('CouchDB and API through nginx', ready);
    await test();
  } finally {
    compose('down', '--volumes', '--timeout', '5');
  }
};

run().catch(err => {
  console.error(err.stack);
  process.exitCode = 1;
});
