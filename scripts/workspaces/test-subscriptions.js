// Run only against a disposable local stack. Fixtures remain in its volumes.
const assert = require('node:assert/strict');
const { createHmac, randomBytes } = require('node:crypto');

const {
  WORKSPACE_TEST_URL: origin = 'http://127.0.0.1:8080',
  COUCHDB_USER: username,
  COUCHDB_PASSWORD: password,
  WORKSPACE_WEBHOOK_SECRET: secret,
} = process.env;
const admin = { username, password };
const api = '/api/v1/workspaces';

const request = async (user, method, path, status, data, headers = {}) => {
  if (user) {
    headers.Authorization = 'Basic ' + Buffer.from(`${user.username}:${user.password}`).toString('base64');
  }
  const response = await fetch(origin + path, {
    method,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(data),
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(response.status, status, `${method} ${path} returned ${response.status}, expected ${status}`);
  return response.json();
};

const createUser = async name => {
  const user = { username: name, password: randomBytes(24).toString('base64url') };
  await request(admin, 'POST', '/api/v3/users', 200, { ...user, roles: ['analytics'] });
  return user;
};

// Simulate a payment provider signing the exact wire bytes, independently of the API verifier.
const deliver = async (event, expected, signedEvent = event) => {
  const timestamp = Math.floor(Date.now() / 1000);
  const mac = createHmac('sha256', secret).update(`${timestamp}.${JSON.stringify(signedEvent)}`).digest('hex');
  const status = typeof expected === 'boolean' ? 200 : expected;
  const result = await request(null, 'POST', `${api}/subscription-events`, status, event, {
    'X-Workspace-Signature': `t=${timestamp},v1=${mac}`,
  });
  if (status === 200) {
    assert.deepEqual(result, { applied: expected });
  }
};

const run = async () => {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d{1,5}$/, 'Use http://127.0.0.1:<port> for WORKSPACE_TEST_URL');
  assert(username && password, 'Set COUCHDB_USER and COUCHDB_PASSWORD for the disposable stack');
  assert(secret && Buffer.byteLength(secret) >= 32, 'Set WORKSPACE_WEBHOOK_SECRET to at least 32 bytes');

  const runId = randomBytes(6).toString('hex');
  const a = `alpha-${runId}`;
  const b = `beta-${runId}`;
  const alice = await createUser(`alice-${runId}`);
  const bob = await createUser(`bob-${runId}`);
  const member = await createUser(`member-${runId}`);
  const recordA = `${api}/${a}/records/sample`;
  const recordB = `${api}/${b}/records/sample`;
  const members = `${api}/${a}/members`;
  const addMember = (user, status) => request(alice, 'POST', members, status, { username: user.username });

  const first = { id: a, owner: alice.username };
  await request(alice, 'POST', api, 403, first);
  const created = await request(admin, 'POST', api, 201, first);
  assert.deepEqual(created.subscription, { status: 'pending', version: 0, plan: null, seats: 0 });
  await request(admin, 'POST', api, 409, first);
  await request(admin, 'POST', api, 201, { id: b, owner: bob.username });
  await request(alice, 'PUT', recordA, 403, { text: 'pending' });
  await addMember(member, 403);
  console.log('Provisioned two pending workspaces. Only the administrator could provision them.');

  const team = { id: `team-${runId}`, workspace_id: a, version: 1, status: 'active', plan: 'team', seats: 2 };
  const solo = { ...team, id: `solo-${runId}`, workspace_id: b, plan: 'solo', seats: 1 };
  await deliver({ ...team, seats: 3 }, 401, team);
  await deliver({ ...solo, seats: 2 }, 400);
  await deliver(team, true);
  await deliver(team, false);
  await deliver({ ...team, seats: 3 }, 409);
  await deliver(solo, true);
  await addMember(member, 200);
  await addMember(bob, 409);
  await request(bob, 'POST', `${api}/${b}/members`, 409, { username: member.username });
  console.log('Verified signatures, duplicate delivery, conflicting versions and team and solo seat limits.');

  await request(member, 'PUT', recordA, 200, { text: 'alpha' });
  await request(bob, 'PUT', recordB, 200, { text: 'beta' });
  await request(bob, 'GET', recordA, 403);
  await request(alice, 'GET', recordB, 403);
  await request(alice, 'PUT', recordB, 403, { text: 'alpha' });
  await request(admin, 'GET', recordA, 403);
  await request(alice, 'GET', `/medic-vault/workspace:${a}`, 403);
  assert.deepEqual(await request(alice, 'GET', recordA, 200), { id: 'sample', text: 'alpha' });
  assert.deepEqual(await request(bob, 'GET', recordB, 200), { id: 'sample', text: 'beta' });
  console.log('Verified isolated records with identical IDs and denied direct vault access.');

  const downgrade = { ...solo, id: `down-${runId}`, workspace_id: a, version: 2 };
  await deliver(downgrade, true);
  await deliver(team, false);
  await request(member, 'GET', recordA, 403);
  await request(member, 'PUT', recordA, 403, { text: 'blocked' });
  assert.deepEqual(await request(alice, 'GET', recordA, 200), { id: 'sample', text: 'alpha' });
  await deliver({ ...downgrade, id: `late-${runId}`, version: 3, status: 'past_due' }, true);
  await request(alice, 'GET', recordA, 403);
  await deliver({ ...team, id: `renew-${runId}`, version: 4 }, true);
  await request(member, 'GET', recordA, 200);
  await deliver({ ...team, id: `cancel-${runId}`, version: 5, status: 'canceled' }, true);
  await request(alice, 'GET', recordA, 403);
  await request(bob, 'GET', recordB, 200);
  console.log('Verified downgrade, reordered delivery, past due, renewal and cancellation.');
};

run().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
