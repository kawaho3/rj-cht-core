// Only the disposable CI overlay uses this synthetic signing fixture.
const assert = require('node:assert/strict');
const { createHash, randomUUID, sign } = require('node:crypto');
const fs = require('node:fs/promises');
const https = require('node:https');
const path = require('node:path');
const { statement } = require('../../core/dedicated/dedicated_hipaa_phi_isolated_vpc_zone_schema');
const { upload } = require('./transfer');
const fixture = require('./test-fixture');

const endpoint = '/api/v2/rj_cht_core/dedicated-hipaa-phi-isolated-vpc-zone';
const origin = 'https://localhost:8443';
const control = (ca, route, cookie, body) => new Promise((resolve, reject) => {
  const headers = body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : { cookie };
  const req = https.request(origin + route, {
    ca, headers, method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(10000),
  }, response => {
    response.setEncoding('utf8');
    let data = '';
    response.on('data', chunk => data += chunk);
    response.on('error', reject);
    response.on('end', () => resolve({ status: response.statusCode, data, cookies: response.headers['set-cookie'] }));
  });
  req.on('error', reject);
  req.end(body);
});

const run = async () => {
  const { RJ_PHI_CLIENT: dir, RJ_PHI_TENANT_ID: tenant, COUCHDB_USER: name, COUCHDB_PASSWORD: password } = process.env;
  assert.equal(tenant, 'ci');
  const read = file => fs.readFile(path.join(dir, file));
  const [apiCA, ca, key, cert, signer] = await Promise.all(
    ['https-ca.crt', 'grpc-ca.crt', 'client.key', 'client.crt', 'test-attestor.key'].map(read)
  );
  const session = await control(apiCA, '/_session', null, new URLSearchParams({ name, password }).toString());
  assert.equal(session.status, 200);
  const cookie = session.cookies?.find(value => value.startsWith('AuthSession='))?.split(';')[0];
  assert(cookie, 'Expected a local CHT session');
  const form = await control(apiCA, '/medic/form:pregnancy', cookie);
  assert.equal(form.status, 200);
  const { _rev: form_rev } = JSON.parse(form.data);
  const options = { apiCA, ca, key, cert, cookie, origin, address: 'localhost:50051' };
  const file = path.join(dir, 'synthetic.mls');
  if (process.argv[2] === '--after-restart') {
    const { request, receipt } = JSON.parse(await read('replay.json'));
    const saved = await control(apiCA, endpoint + '/' + receipt.id, cookie);
    assert.equal(saved.status, 200);
    assert.deepEqual(JSON.parse(saved.data), receipt);
    assert.deepEqual(await upload(options, request, file), receipt);
    console.log('Verified the original REST and gRPC receipts after API restart.');
    return;
  }
  const bytes = fixture();
  const payload = {
    version: 1, encryption: 'R08_OPENMLS_1', form_id: 'pregnancy', form_rev,
    bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
  };
  const manifest = () => {
    const id = randomUUID();
    const proof = sign(null, statement(tenant, name, id, payload), signer).toString('base64url');
    return { key: id, payload: { ...payload, attestation: proof } };
  };

  const first = manifest();
  const changed = Buffer.from(bytes);
  changed[100] = 255 - changed[100];
  await fs.writeFile(file, changed);
  await assert.rejects(upload(options, first, file), /CHECKSUM_MISMATCH/);
  await fs.writeFile(file, bytes);

  const times = [];
  const files = new Set();
  for (let index = 0; index < 100; index++) {
    const input = index ? manifest() : first;
    const start = performance.now();
    const result = await upload(options, input, file);
    times.push(performance.now() - start);
    assert.equal(result.status, 'committed');
    assert.equal(result.received, bytes.length);
    assert.deepEqual(await upload(options, input, file), result);
    const saved = await control(apiCA, endpoint + '/' + result.id, cookie);
    assert.equal(saved.status, 200);
    assert.deepEqual(JSON.parse(saved.data), result);
    if (index === 0) {
      const replay = JSON.stringify({ request: first, receipt: result });
      await fs.writeFile(path.join(dir, 'replay.json'), replay, { flag: 'wx', mode: 0o600 });
    }
    files.add(payload.sha256 + '  ' + result.id + '.mls');
  }
  assert.equal(files.size, times.length);
  await fs.writeFile(path.join(dir, 'expected'), [...files].join('\n') + '\n');
  const p95 = times.sort((a, b) => a - b)[94];
  console.log(JSON.stringify({ bytes: bytes.length, jobs: times.length, identical_replays: 100, p95_ms: p95 }));
  assert(p95 < 650, 'Synthetic batch turnaround exceeded the 650 ms target');
};

run().catch(error => {
  console.error('Synthetic archive verification failed', error.code || error.name, error.stack?.split('\n')[1]);
  process.exitCode = 1;
});
