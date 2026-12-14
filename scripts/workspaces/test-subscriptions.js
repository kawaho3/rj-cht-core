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

const send = async (user, method, path, data, headers = {}) => {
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
  return { status: response.status, body: await response.json() };
};

const request = async (user, method, path, status, data, headers) => {
  const result = await send(user, method, path, data, headers);
  assert.equal(result.status, status, `${method} ${path} returned ${result.status}, expected ${status}`);
  return result.body;
};

const createUser = async name => {
  const user = { username: name, password: randomBytes(24).toString('base64url') };
  await request(admin, 'POST', '/api/v3/users', 200, { ...user, roles: ['analytics'] });
  return user;
};

// Simulate a payment provider signing the exact wire bytes, independently of the API verifier.
const deliver = async (event, status = 200, signedEvent = event) => {
  const timestamp = Math.floor(Date.now() / 1000);
  const mac = createHmac('sha256', secret).update(`${timestamp}.${JSON.stringify(signedEvent)}`).digest('hex');
  return request(null, 'POST', `${api}/subscription-events`, status, event, {
    'X-Workspace-Signature': `t=${timestamp},v1=${mac}`,
  });
};

const claimLastSeat = async (owner, workspace, candidates) => {
  const join = ({ username }) => send(owner, 'POST', `${workspace}/members`, { username });
  const results = await Promise.all(candidates.map(join));
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  const winner = candidates[results.findIndex(r => r.status === 200)];
  const loser = candidates[results.findIndex(r => r.status === 409)];
  const roster = await request(owner, 'GET', workspace, 200);
  assert.deepEqual(roster.members, [owner.username, winner.username]);
  await request(loser, 'GET', `${workspace}/records/sample`, 403);
  return winner;
};

const checkDeactivation = async (owner, member, record) => {
  // Simulate a partially completed CHT deletion. The login is still valid.
  const path = `/medic/org.couchdb.user:${member.username}`;
  const settings = await request(admin, 'GET', path, 200);
  await request(admin, 'PUT', path, 201, { ...settings, inactive: true });
  assert.equal((await request(admin, 'GET', path, 200)).inactive, true);
  await request(member, 'GET', record, 403);
  await request(member, 'PUT', record, 403, { text: 'disabled' });
  assert.deepEqual(await request(owner, 'GET', record, 200), { id: 'sample', text: 'alpha' });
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
  const candidates = [await createUser(`first-${runId}`), await createUser(`second-${runId}`)];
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
  await addMember(candidates[0], 403);
  console.log('Provisioned two pending workspaces. Only the administrator could provision them.');

  const team = { id: `team-${runId}`, workspace_id: a, version: 1, status: 'active', plan: 'team', seats: 2 };
  const solo = { ...team, id: `solo-${runId}`, workspace_id: b, plan: 'solo', seats: 1 };
  await deliver({ ...team, seats: 3 }, 401, team);
  await deliver({ ...solo, seats: 2 }, 400);
  const deliveries = await Promise.all([deliver(team), deliver(team)]);
  assert.deepEqual(deliveries.map(result => result.applied).sort(), [false, true]);
  assert.deepEqual(await deliver(team), { applied: false });
  await deliver({ ...team, seats: 3 }, 409);
  assert.deepEqual(await deliver(solo), { applied: true });
  const member = await claimLastSeat(alice, `${api}/${a}`, candidates);
  await addMember(bob, 409);
  await request(bob, 'POST', `${api}/${b}/members`, 409, { username: member.username });
  console.log('Verified signatures, concurrent deliveries, conflicting versions and competing seat requests.');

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
  assert.deepEqual(await deliver(downgrade), { applied: true });
  assert.deepEqual(await deliver(team), { applied: false });
  await request(member, 'GET', recordA, 403);
  await request(member, 'PUT', recordA, 403, { text: 'blocked' });
  assert.deepEqual(await request(alice, 'GET', recordA, 200), { id: 'sample', text: 'alpha' });
  const late = { ...downgrade, id: `late-${runId}`, version: 3, status: 'past_due' };
  assert.deepEqual(await deliver(late), { applied: true });
  await request(alice, 'GET', recordA, 403);
  assert.deepEqual(await deliver({ ...team, id: `renew-${runId}`, version: 4 }), { applied: true });
  await request(member, 'GET', recordA, 200);
  await checkDeactivation(alice, member, recordA);
  console.log('Verified that inactive accounts lose access even while their login remains valid.');
  const canceled = { ...team, id: `cancel-${runId}`, version: 5, status: 'canceled' };
  assert.deepEqual(await deliver(canceled), { applied: true });
  await request(alice, 'GET', recordA, 403);
  await request(bob, 'GET', recordB, 200);
  console.log('Verified downgrade, reordered delivery, past due, renewal and cancellation.');
};

run().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
