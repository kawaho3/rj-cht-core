const { expect } = require('chai');
const sinon = require('sinon');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');
const { execFileSync, execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const express = require('express');
const { Yaml } = require('@stoplight/spectral-parsers');
const loader = require('@grpc/proto-loader');
const { trace, ROOT_CONTEXT } = require('@opentelemetry/api');
const auth = require('../../../src/auth');
const db = require('../../../src/db');
const controller = require('../../../src/controllers/dedicated-zone');
const client = require('../../../../scripts/phi/transfer');
const fixture = require('../../../../scripts/phi/test-fixture');
const schema = require('../../../../core/dedicated/dedicated_hipaa_phi_isolated_vpc_zone_schema');
const { createAdapter } = require('../../../../core/dedicated/dedicated_hipaa_phi_isolated_vpc_zone_adapter');
const { createService } = require('../../../../core/dedicated/dedicated_hipaa_phi_isolated_vpc_zone_service');

const endpoint = '/api/v2/rj_cht_core/dedicated-hipaa-phi-isolated-vpc-zone';
const revision = '1-' + 'a'.repeat(32);
const providerError = status => Object.assign(new Error('private detail'), { status, reason: 'private detail' });
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

const frames = (...parts) => parts.values();

describe('R39-F02 dedicated zone', () => {
  let root;
  let server;
  let config;
  let options;
  let signer;
  let rpc;
  let zone;
  let docs;
  let manifest;
  let bytes;
  let file;

  const attest = (payload, key = crypto.randomUUID()) => {
    const message = schema.statement('tenant-a', 'operator', key, payload);
    const attestation = crypto.sign(null, message, signer).toString('base64url');
    return { key, payload: { ...payload, attestation } };
  };
  const actor = () => zone.authorize({ headers: { cookie: 'a' } });
  const submit = () => client.submit(options, manifest);
  const upload = () => client.upload(options, manifest, file, () => {});
  const receive = (id, parts, authorize = actor, cancelled = false) => zone.service.transfer(
    authorize, frames({ part: 'open_id', open_id: id }, ...parts), sinon.stub().resolves(), () => cancelled
  );
  const parts = () => [
    { part: 'block', block: bytes.subarray(0, schema.BLOCK) },
    { part: 'block', block: bytes.subarray(schema.BLOCK) },
    { part: 'finish_sha256', finish_sha256: hash(bytes) },
  ];

  const request = (id, cookie = 'a') => new Promise((resolve, reject) => {
    const req = https.get(options.origin + endpoint + '/' + id, { ca: config.ca, headers: { cookie } }, res => {
      let text = '';
      res.on('data', data => text += data);
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
    });
    req.on('error', reject);
  });

  before(async function() {
    this.timeout(10000);
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'rj-zone-test-'));
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
      '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1', '-keyout', 'server.key', '-out', 'server.crt',
    ], { cwd: root, stdio: 'ignore' });
    await fs.copyFile(path.join(root, 'server.crt'), path.join(root, 'client-ca.crt'));
    const keys = crypto.generateKeyPairSync('ed25519');
    signer = keys.privateKey;
    await fs.writeFile(path.join(root, 'r08.pub'), keys.publicKey.export({ format: 'pem', type: 'spki' }));
    await fs.writeFile(path.join(root, 'audit.key'), crypto.randomBytes(32));
    config = await controller.configure('tenant-a', root, root);
    zone = controller.createZone(config);
    server = https.createServer(config, express().use(endpoint, zone.router));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    rpc = await controller.listen(config, zone, '127.0.0.1:0');
    options = {
      origin: 'https://127.0.0.1:' + server.address().port, address: 'localhost:' + rpc.port,
      cookie: 'a', apiCA: config.ca, ca: config.ca, key: config.key, cert: config.cert,
    };
    file = path.join(root, 'fixture.mls');
  });

  beforeEach(async () => {
    docs = new Map();
    sinon.stub(auth, 'getUserCtx').callsFake(req => Promise.resolve({
      name: req.headers.cookie === 'a' ? 'operator' : 'other', roles: ['online', 'manager'],
    }));
    sinon.stub(auth, 'isOnlineOnly').returns(true);
    sinon.stub(auth, 'hasAllPermissions').returns(true);
    sinon.stub(db.medic, 'get').resolves({ type: 'form', _rev: revision, _attachments: { xml: {} } });
    sinon.stub(db.sentinel, 'get').callsFake(id => docs.has(id) ?
      Promise.resolve(structuredClone(docs.get(id))) : Promise.reject(providerError(404)));
    sinon.stub(db.sentinel, 'put').callsFake(doc => {
      if (docs.get(doc._id)?._rev !== doc._rev) {
        return Promise.reject(providerError(409));
      }
      const rev = crypto.randomUUID();
      docs.set(doc._id, structuredClone({ ...doc, _rev: rev }));
      return Promise.resolve({ ok: true, rev });
    });
    bytes = fixture();
    await fs.writeFile(file, bytes);
    manifest = attest({
      version: 1, form_id: 'pregnancy', form_rev: revision, encryption: 'R08_OPENMLS_1',
      bytes: bytes.length, sha256: hash(bytes),
    });
  });

  afterEach(() => sinon.restore());

  after(async () => {
    rpc?.server.forceShutdown();
    server?.close();
    await fs.rm(root, { force: true, recursive: true });
  });

  it('keeps the v1 receipt and frame fields aligned across REST and bidirectional gRPC', async () => {
    const directory = path.resolve(__dirname, '../../../../core/dedicated');
    const spec = Yaml.parse(await fs.readFile(path.join(directory, 'openapi.yml'), 'utf8'));
    expect(spec.diagnostics).to.be.empty;
    expect(spec.data.info.version).to.equal('1.0.0');
    expect(spec.data.paths[endpoint].post.parameters[0].name).to.equal('Idempotency-Key');
    expect(spec.data.paths[endpoint + '/{id}'].get.responses).to.have.property('200');
    const { Manifest, Receipt } = spec.data.components.schemas;
    expect(manifest.payload).to.have.all.keys(Manifest.required);
    expect(Manifest.properties.bytes.maximum).to.equal(schema.MAX_BYTES);
    expect(Receipt.properties.event.enum).to.deep.equal([schema.EVENT]);
    const descriptor = loader.loadSync(path.join(directory, 'zone.proto'), { keepCase: true });
    const rpc = descriptor['internal.core.v1.DedicatedZone'].Transfer;
    expect(rpc).to.include({ requestStream: true, responseStream: true });
    const tags = message => message.type.field.map(field => [field.number, field.name]);
    expect(tags(rpc.requestType)).to.deep.equal([[1, 'open_id'], [2, 'block'], [3, 'finish_sha256']]);
    expect(tags(rpc.responseType)).to.deep.equal([
      [1, 'version'], [2, 'event'], [3, 'id'], [4, 'status'], [5, 'received'], [6, 'sha256'], [7, 'audit_checksum'],
    ]);
    const receipt = await submit();
    expect(receipt).to.have.all.keys(Receipt.required);
    expect(receipt).to.have.all.keys(rpc.responseType.type.field.map(field => field.name));
  });

  it('streams an authenticated batch with ordered acknowledgements and replays the immutable result', async () => {
    const progress = [];
    const result = await client.upload(options, manifest, file, event => progress.push(event));
    expect(progress.map(event => event.status)).to.deep.equal(['accepted', 'receiving', 'receiving', 'committed']);
    expect(progress.map(event => event.received)).to.deep.equal([0, schema.BLOCK, bytes.length, bytes.length]);
    expect(new Set(progress.map(event => event.audit_checksum)).size).to.equal(4);
    expect(result.event).to.equal(schema.EVENT);
    expect(result.sha256).to.equal(hash(bytes));
    expect(await request(result.id)).to.deep.equal({ status: 200, body: result });
    expect(await upload()).to.deep.equal(result);
    expect(db.sentinel.put.callCount).to.equal(2);
    expect(db.medic.get.calledWith('form:pregnancy')).to.equal(true);
    expect(auth.hasAllPermissions.firstCall.args[1]).to.deep.equal(['can_configure', 'can_export_all']);
    const stored = [...docs.values()][0];
    expect(stored).to.include({ type: schema.TYPE, tenant_id: config.tenant, idempotency_key: manifest.key });
    expect(JSON.stringify(stored)).not.to.include('operator');
    const archived = path.join(config.vault, result.id + '.mls');
    const handle = await fs.open(archived, 'r+');
    try {
      expect(await handle.readFile()).to.deep.equal(bytes);
      expect((await handle.stat()).mode % 0o1000).to.equal(0o600);
      const damaged = Buffer.alloc(bytes.length);
      expect((await handle.write(damaged, 0, damaged.length, 0)).bytesWritten).to.equal(bytes.length);
    } finally {
      await handle.close();
    }
    await expect(upload()).to.be.rejectedWith('ARCHIVE_INTEGRITY');
  });

  it('requires matching stored bytes when replaying a receipt in a restored service', async () => {
    const committed = await upload();
    const backup = JSON.stringify([...docs]);
    const location = path.join(root, 'restored');
    const restored = await controller.configure('tenant-a', root, location);
    const zoneAfterRestart = controller.createZone(restored);
    const savedFile = path.join(restored.vault, committed.id + '.mls');
    const authorize = () => zoneAfterRestart.authorize({ headers: { cookie: 'a' } });
    docs = new Map(JSON.parse(backup));
    const results = [];
    const replay = () => zoneAfterRestart.service.transfer(
      authorize, frames({ part: 'open_id', open_id: committed.id }), receipt => results.push(receipt), () => false
    );
    await expect(replay()).to.be.rejectedWith(/ENOENT/);
    expect(results).to.be.empty;
    await fs.writeFile(savedFile, Buffer.alloc(bytes.length), { mode: 0o600 });
    await expect(replay()).to.be.rejectedWith('ARCHIVE_INTEGRITY');
    expect(results).to.be.empty;
    await fs.copyFile(path.join(config.vault, committed.id + '.mls'), savedFile);
    await replay();
    expect(results).to.deep.equal([committed]);
    expect(JSON.stringify([...docs])).to.equal(backup);
    expect(db.sentinel.put.callCount).to.equal(2);
  });

  it('keeps the listener and control routes disabled for an unconfigured deployment', async () => {
    sinon.stub(process, 'env').value({ ...process.env, RJ_PHI_TENANT_ID: '' });
    expect(await controller.start()).to.equal(undefined);
    const sendStatus = sinon.spy();
    controller.route({}, { sendStatus });
    expect(sendStatus.calledOnceWithExactly(404)).to.equal(true);
  });

  it('rejects malformed control receipts before sending a file', async () => {
    const job = await submit();
    const control = sinon.stub(zone.service, 'submit');
    const stream = sinon.spy(zone.service, 'transfer');
    for (const edit of [
      { version: 2 }, { event: 'other' }, { audit_checksum: 'invalid' }, { status: 'receiving' },
      { received: 1 }, { status: 'committed', received: bytes.length - 1 },
    ]) {
      control.resolves({ ...job, ...edit });
      await expect(upload()).to.be.rejectedWith('Invalid receipt');
    }
    expect(stream.called).to.equal(false);
  });

  it('does not report a short or inconsistent committed replay as successful', async () => {
    const committed = await upload();
    const transfer = sinon.stub(zone.service, 'transfer');
    for (const edit of [{ received: bytes.length - 1 }, { audit_checksum: 'd'.repeat(64) }]) {
      transfer.callsFake(async (authorize, input, send) => {
        await input.next();
        await send({ ...committed, ...edit });
      });
      const progress = sinon.spy();
      await expect(client.upload(options, manifest, file, progress)).to.be.rejectedWith('Unconfirmed transfer');
      expect(progress.called).to.equal(false);
    }
  });

  it('denies unencrypted control traffic before consulting the session', async () => {
    const plain = express().use(endpoint, zone.router).listen(0, '127.0.0.1');
    try {
      await once(plain, 'listening');
      const response = await fetch('http://127.0.0.1:' + plain.address().port + endpoint + '/' + hash(bytes));
      expect(response.status).to.equal(403);
      expect((await response.json()).code).to.equal('HTTPS_REQUIRED');
      expect(auth.getUserCtx.called).to.equal(false);
    } finally {
      plain.close();
    }
  });

  it('loads pinned credentials in the command-line client and leaves the source files intact', async function() {
    this.timeout(15000);
    for (const name of ['client.crt', 'https-ca.crt', 'grpc-ca.crt']) {
      await fs.writeFile(path.join(root, name), config.cert);
    }
    await fs.writeFile(path.join(root, 'client.key'), config.key, { mode: 0o600 });
    const input = path.join(root, 'manifest.json');
    const invalid = path.join(root, 'invalid.json');
    const malformed = structuredClone(manifest);
    malformed.payload.extra = 'synthetic field that must stay local';
    await fs.writeFile(invalid, JSON.stringify(malformed));
    await fs.writeFile(input, JSON.stringify(manifest));
    const script = require.resolve('../../../../scripts/phi/transfer');
    const settings = {
      env: {
        ...process.env, RJ_PHI_CLIENT: root, RJ_PHI_ORIGIN: options.origin,
        RJ_PHI_GRPC: options.address, RJ_PHI_COOKIE: options.cookie,
      },
      timeout: 12000,
    };
    const received = sinon.spy();
    server.on('request', received);
    try {
      await expect(promisify(execFile)(process.execPath, [script, invalid, file], settings))
        .to.be.rejectedWith('Transfer unconfirmed');
      expect(received.callCount).to.equal(0);
      expect(auth.getUserCtx.callCount).to.equal(0);
      expect(db.sentinel.put.callCount).to.equal(0);
    } finally {
      server.off('request', received);
    }
    const { stdout } = await promisify(execFile)(process.execPath, [script, input, file], settings);
    const result = JSON.parse(stdout.trim().split('\n').at(-1));
    expect(result).to.deep.equal((await request(result.id)).body);
    expect(result.status).to.equal('committed');
    expect(await fs.readFile(file)).to.deep.equal(bytes);
    expect(JSON.parse(await fs.readFile(input, 'utf8'))).to.deep.equal(manifest);
  });

  it('rejects a missing TLS client certificate before checking the CHT session', async () => {
    const job = await submit();
    auth.getUserCtx.resetHistory();
    const anonymous = { ...options, key: undefined, cert: undefined };
    await expect(client.transfer(anonymous, job, file, () => {})).to.be.rejectedWith('UNAVAILABLE');
    expect(auth.getUserCtx.called).to.equal(false);
    expect((await request(job.id)).body.status).to.equal('accepted');
  });

  it('limits a fivefold burst and lets deferred jobs finish with stable receipts', async function() {
    this.timeout(10000);
    const fresh = controller.createZone(config);
    const account = await actor();
    const inputs = Array.from({ length: 40 }, () => attest(manifest.payload));
    const submitJob = input => fresh.service.submit(account, input.key, input.payload);
    const jobs = await Promise.all(inputs.map(submitJob));
    const results = new Map();
    const open = job => fresh.service.transfer(
      () => Promise.resolve(account), frames({ part: 'open_id', open_id: job.id }, ...parts()), receipt => {
        if (receipt.status === 'committed') {
          results.set(receipt.id, receipt);
        }
      }, () => false
    );
    const burst = await Promise.allSettled(jobs.map(open));
    expect(burst.filter(result => result.status === 'fulfilled')).to.have.length(8);
    for (const [index, result] of burst.entries()) {
      if (result.status === 'rejected') {
        expect(result.reason.status).to.equal(503);
        await open(jobs[index]);
      }
    }
    expect(results.size).to.equal(40);
    for (let i = 0; i < 5; i++) {
      const replays = await Promise.all(inputs.map(submitJob));
      replays.forEach(receipt => expect(receipt).to.deep.equal(results.get(receipt.id)));
    }
    expect(db.sentinel.put.callCount).to.equal(80);
  });

  it('limits spans to operation and timing and isolates telemetry failures', async () => {
    const tracer = { startSpan: sinon.stub().throws(new Error('export unavailable')) };
    sinon.stub(trace, 'getTracer').returns(tracer);
    const result = await upload();
    await new Promise(resolve => setImmediate(resolve));
    expect(result.status).to.equal('committed');
    const spans = tracer.startSpan.getCalls().map(call => call.args);
    expect(spans.map(args => args[0])).to.include.members(['DedicatedZone.Submit', 'DedicatedZone.Transfer']);
    for (const [, settings, context] of spans) {
      expect(settings).to.have.all.keys('startTime');
      expect(context).to.equal(ROOT_CONTEXT);
    }
  });

  it('cleans partial files, rejects changed bytes and permits a retry from the start', async () => {
    const corrupted = Buffer.from(bytes);
    corrupted[100] = 255 - corrupted[100];
    await fs.writeFile(file, corrupted);
    await expect(upload()).to.be.rejectedWith('CHECKSUM_MISMATCH');
    const job = [...docs.values()][0];
    expect(job.status).to.equal('accepted');
    expect((await fs.readdir(config.vault)).some(name => name.endsWith('.part'))).to.equal(false);
    await fs.writeFile(file, bytes);
    expect((await upload()).status).to.equal('committed');
  });

  it('deduplicates concurrent jobs and rejects a different signed payload under a reused key', async () => {
    const [first, second] = await Promise.all([submit(), submit()]);
    expect(first).to.deep.equal(second);
    const [a, b] = await Promise.all([upload(), upload()]);
    expect(a).to.deep.equal(b);
    expect(docs.size).to.equal(1);
    manifest = attest({ ...manifest.payload, bytes: 100 }, manifest.key);
    await expect(submit()).to.be.rejectedWith('HTTP 409');
  });

  it('isolates other actors, changed roles and tenant domains for control and stream access', async () => {
    const { id } = await submit();
    expect((await request(id, 'b')).status).to.equal(404);
    expect((await request('invalid')).status).to.equal(404);
    await expect(client.submit({ ...options, cookie: 'b' }, manifest)).to.be.rejectedWith('HTTP 403');
    await expect(client.transfer({ ...options, cookie: 'b' }, { id }, file, () => {})).to.be.rejectedWith('NOT_FOUND');
    const second = controller.createZone({ ...config, tenant: 'tenant-b' });
    const foreign = await second.authorize({ headers: { cookie: 'a' } });
    await expect(second.service.get(foreign, id)).to.be.rejectedWith('NOT_FOUND');
    await expect(second.service.submit(foreign, manifest.key, manifest.payload)).to.be.rejectedWith('R08_PROOF');
    auth.getUserCtx.resolves({ name: 'operator', roles: ['online'] });
    expect((await request(id)).status).to.equal(404);
  });

  it('fails closed on absent sessions, offline users, permission revocation and provider failure', async () => {
    auth.getUserCtx.onFirstCall().rejects(providerError(401)).onSecondCall().resolves({});
    await expect(submit()).to.be.rejectedWith('HTTP 401');
    await expect(submit()).to.be.rejectedWith('HTTP 401');
    auth.isOnlineOnly.onFirstCall().returns(false);
    auth.hasAllPermissions.onFirstCall().returns(false);
    await expect(submit()).to.be.rejectedWith('HTTP 403');
    await expect(submit()).to.be.rejectedWith('HTTP 403');
    auth.getUserCtx.rejects(providerError(503));
    const { body } = await request(hash(bytes));
    expect(body).to.include({ code: 'OWN39_PROVIDER_UNAVAILABLE', retryable: true, degraded_fallback_used: true });
    expect(body.correlation_id).to.be.a('string');
    expect(JSON.stringify(body)).not.to.include('private detail');
    expect(docs.size).to.equal(0);
  });

  it('checks the exact XForm revision at acceptance and again before publishing', async () => {
    db.medic.get.onFirstCall().rejects(providerError(404)).onSecondCall().rejects(providerError(403));
    await expect(submit()).to.be.rejectedWith('HTTP 409');
    await expect(submit()).to.be.rejectedWith('HTTP 503');
    const { id } = await submit();
    db.medic.get.resolves({ type: 'form', _rev: revision, _attachments: {} });
    await expect(receive(id, parts())).to.be.rejectedWith('FORM_CHANGED');
    expect((await request(id)).body.status).to.equal('accepted');
  });

  it('rejects arbitrary metadata, missing proof, bad keys and altered signatures before any DB write', async () => {
    const { payload, key } = manifest;
    for (const change of [
      { version: 2 }, { tenant_id: 'override' }, { patient: 'forbidden' }, { bytes: 0 }, { bytes: 4.1 },
      { encryption: 'plaintext' }, { sha256: 'invalid' }, { form_id: '../secret' }, { form_rev: '1-a' },
      { bytes: schema.MAX_BYTES + 1 }, { attestation: '' },
    ]) {
      expect(() => schema.parse(config, 'operator', key, { ...payload, ...change })).to.throw('INVALID_MANIFEST');
    }
    expect(() => schema.parse(config, 'operator', '', payload)).to.throw('INVALID_MANIFEST');
    expect(() => schema.parse(config, 'operator', key, { ...payload, bytes: 65 })).to.throw('R08_PROOF');
    await expect(client.submit(options, { key, payload: { data: 'x'.repeat(2300) } })).to.be.rejectedWith('HTTP 413');
    expect(docs.size).to.equal(0);
  });

  it('rejects plaintext and malformed MLS wire headers even when the manifest is signed', async () => {
    for (const [offset, value] of [[0, 1], [4, 0], [4, 255], [4, 64], [17, 3], [19, 2], [48, 0]]) {
      const invalid = Buffer.from(bytes);
      invalid[offset] = value;
      expect(() => schema.checkEnvelope(invalid, bytes.length)).to.throw('INVALID_MLS_ENVELOPE');
    }
    expect(() => schema.checkEnvelope(Buffer.alloc(3), 3)).to.throw('INVALID_MLS_ENVELOPE');
    const invalid = Buffer.alloc(90);
    manifest = attest({ ...manifest.payload, bytes: invalid.length, sha256: hash(invalid) });
    await fs.writeFile(file, invalid);
    await expect(upload()).to.be.rejectedWith('INVALID_MLS_ENVELOPE');
  });

  it('prevents truncation, reordered frames, cancelled streams and revoked access at commit', async () => {
    const { id } = await submit();
    await expect(zone.service.transfer(actor, frames(), undefined, () => false)).to.be.rejectedWith('INVALID_OPEN');
    await expect(receive(id, [])).to.be.rejectedWith('MISSING_FINISH');
    await expect(receive(id, [parts()[1]])).to.be.rejectedWith('INVALID_BLOCK');
    await expect(receive(id, [...parts(), ...parts()])).to.be.rejectedWith('CHECKSUM_MISMATCH');
    const changed = sinon.stub().onFirstCall().resolves(await actor()).onSecondCall().resolves({ owner: 'other' });
    await expect(receive(id, parts(), changed)).to.be.rejectedWith('ACCESS_CHANGED');
    await expect(receive(id, parts(), actor, true)).to.be.rejectedWith('Zone provider unavailable');
    expect((await request(id)).body.status).to.equal('accepted');
  });

  it('resumes after a database outage between publishing ciphertext and confirming the receipt', async () => {
    const { id } = await submit();
    db.sentinel.put.onSecondCall().rejects(providerError(403));
    expect((await upload()).status).to.equal('committed');
    expect((await request(id)).body.status).to.equal('committed');
    expect(db.sentinel.put.callCount).to.equal(3);
  });

  it('detects modified event history and refuses wrong-tenant records', async () => {
    const { id } = await upload();
    const job = [...docs.values()][0];
    for (const edit of [{ events: [] }, { audit_checksum: 'x' }, { payload_json: {} }, { status: 'unexpected' }]) {
      docs.set(job._id, { ...job, ...edit });
      expect((await request(id)).status).to.equal(500);
    }
    docs.set(job._id, { ...job, tenant_id: 'different' });
    expect((await request(id)).status).to.equal(404);
  });

  it('returns a retryable fallback in under 500 ms when storage stalls', async () => {
    db.sentinel.get.returns(new Promise(() => {}));
    const start = performance.now();
    const result = await request(hash(bytes));
    expect(performance.now() - start).to.be.below(500);
    expect(result.status).to.equal(503);
    expect(result.body.retryable).to.equal(true);
  });

  it('returns a retryable gRPC error within 500 ms of a stalled archive write and cleans up late I/O', async () => {
    const job = await submit();
    const open = fs.open;
    const blocked = Promise.withResolvers();
    const cleaned = Promise.withResolvers();
    const unlink = fs.unlink;
    sinon.stub(fs, 'unlink').callsFake(async name => {
      await unlink(name);
      if (name.endsWith('.part')) {
        cleaned.resolve();
      }
    });
    sinon.stub(fs, 'open').callsFake(async (...args) => {
      const handle = await open(...args);
      if (args[0].endsWith('.part')) {
        const write = handle.writeFile.bind(handle);
        sinon.stub(handle, 'writeFile').callsFake(async block => {
          await blocked.promise;
          return write(block);
        });
      }
      return handle;
    });
    const progress = [];
    const timer = setTimeout(blocked.resolve, 800);
    const start = performance.now();
    try {
      const error = await client.transfer(options, job, file, event => progress.push(event.status)).catch(err => err);
      expect(performance.now() - start).to.be.below(500);
      expect(JSON.parse(error.details)).to.include({
        code: 'OWN39_PROVIDER_UNAVAILABLE', retryable: true, degraded_fallback_used: true,
      });
    } finally {
      clearTimeout(timer);
      blocked.resolve();
      await cleaned.promise;
    }
    expect(progress).to.deep.equal(['accepted']);
    expect((await request(job.id)).body.status).to.equal('accepted');
    expect(await fs.readdir(config.vault)).not.to.include(job.id + '.mls');
    expect((await upload()).status).to.equal('committed');
  });

  it('keeps timed-out archive replays in the admission limit until the underlying reads settle', async () => {
    const job = await upload();
    const blocked = Promise.withResolvers();
    const verify = sinon.stub().returns(blocked.promise);
    const service = createService(config, { read: db.sentinel.get }, { verify });
    const send = sinon.stub().resolves();
    const replay = () => service.transfer(actor, frames({ part: 'open_id', open_id: job.id }), send, () => false);
    const timer = setTimeout(blocked.resolve, 800);
    const start = performance.now();
    try {
      const results = await Promise.allSettled(Array.from({ length: 8 }, replay));
      expect(performance.now() - start).to.be.below(500);
      expect(results.every(r => r.status === 'rejected' && r.reason.status === 503)).to.equal(true);
      await expect(replay()).to.be.rejectedWith('Zone provider unavailable');
      expect(verify.callCount).to.equal(8);
    } finally {
      clearTimeout(timer);
      blocked.resolve();
      await new Promise(resolve => setImmediate(resolve));
    }
    expect(send.called).to.equal(false);
    await replay();
    expect(send.calledOnce).to.equal(true);
  });

  it('recovers an uncertain publication without replacing the archive or committing after timeout', async () => {
    const job = await submit();
    const link = fs.link;
    const blocked = Promise.withResolvers();
    const linked = Promise.withResolvers();
    const pending = sinon.stub(fs, 'link').callsFake(async (...args) => {
      await link(...args);
      linked.resolve();
      await blocked.promise;
    });
    const attempt = receive(job.id, parts());
    const timer = setTimeout(blocked.resolve, 800);
    try {
      await linked.promise;
      await expect(attempt).to.be.rejectedWith('Zone provider unavailable');
    } finally {
      clearTimeout(timer);
      blocked.resolve();
      pending.restore();
    }
    const archived = path.join(config.vault, job.id + '.mls');
    const original = await fs.open(archived, 'r');
    try {
      expect((await request(job.id)).body.status).to.equal('accepted');
      expect((await upload()).status).to.equal('committed');
      const identity = await original.stat();
      expect(await original.readFile()).to.deep.equal(bytes);
      // Compare the published directory entry to the still-open file without reopening by path.
      const current = await fs.lstat(archived);
      expect(current.isFile()).to.equal(true);
      expect(current.dev).to.equal(identity.dev);
      expect(current.ino).to.equal(identity.ino);
    } finally {
      await original.close();
    }
    expect(db.sentinel.put.callCount).to.equal(2);
    expect((await fs.readdir(config.vault)).some(name => name.endsWith('.part'))).to.equal(false);
  });

  it('checks current permission after syncing the temporary file and before publication', async () => {
    const job = await submit();
    const open = fs.open;
    sinon.stub(fs, 'open').callsFake(async (...args) => {
      const handle = await open(...args);
      if (args[0].endsWith('.part')) {
        const sync = handle.sync.bind(handle);
        sinon.stub(handle, 'sync').callsFake(async () => {
          await sync();
          auth.hasAllPermissions.returns(false);
        });
      }
      return handle;
    });
    await expect(receive(job.id, parts())).to.be.rejectedWith('FORBIDDEN');
    expect(await fs.readdir(config.vault)).not.to.include(job.id + '.mls');
    expect(db.sentinel.put.callCount).to.equal(1);
  });

  it('preserves the separate frame idle budget while a healthy transfer waits for the client', async () => {
    const job = await submit();
    const stream = async function*() {
      yield { part: 'open_id', open_id: job.id };
      await delay(410);
      yield* parts();
    };
    const send = sinon.stub().resolves();
    await zone.service.transfer(actor, stream(), send, () => false);
    expect(send.lastCall.args[0].status).to.equal('committed');
  });

  it('retries temporary failures three times then opens the circuit on the fifth failure', async () => {
    const clock = sinon.stub(Date, 'now').returns(10000);
    const store = createAdapter(db);
    db.sentinel.get.rejects(providerError(429)).onFirstCall().rejects(providerError(503));
    sinon.stub(db.sentinel, 'info').resolves({});
    const read = () => store.read('job');
    await expect(read()).to.be.rejectedWith('unavailable');
    expect(db.sentinel.get.callCount).to.equal(4);
    await expect(read()).to.be.rejectedWith('unavailable');
    await expect(read()).to.be.rejectedWith('unavailable');
    expect(db.sentinel.get.callCount).to.equal(5);
    clock.returns(25000);
    db.sentinel.get.resolves({});
    await read();
    expect(db.sentinel.info.callCount).to.equal(1);
  });

  it('fails closed on an unknown tenant, missing keys and a public archive directory', async () => {
    await expect(controller.configure('../bad', root, root)).to.be.rejectedWith('Invalid dedicated zone tenant');
    await expect(controller.configure('test', root + '/absent', root)).to.be.rejectedWith('ENOENT');
    await fs.mkdir(path.join(root, 'exposed'));
    await fs.chmod(path.join(root, 'exposed'), 0o755);
    await expect(controller.configure('exposed', root, root)).to.be.rejectedWith('private directory');
  });
});
