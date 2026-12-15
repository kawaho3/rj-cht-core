// Usage: node scripts/phi/transfer.js manifest.json sealed.mls
// The caller supplies an already encrypted R08 envelope and its detached attestation.
const { randomInt } = require('node:crypto');
const fs = require('node:fs');
const { setTimeout: delay } = require('node:timers/promises');
const path = require('node:path');
const https = require('node:https');
const grpc = require('@grpc/grpc-js');
const loader = require('@grpc/proto-loader');
const { BLOCK, EVENT, digest } = require('../../core/dedicated/dedicated_hipaa_phi_isolated_vpc_zone_schema');

const endpoint = '/api/v2/rj_cht_core/dedicated-hipaa-phi-isolated-vpc-zone';
const definition = loader.loadSync(path.resolve(__dirname, '../../core/dedicated/zone.proto'), {
  keepCase: true, defaults: true, oneofs: true,
});
const { DedicatedZone } = grpc.loadPackageDefinition(definition).internal.core.v1;

const submit = (options, manifest) => new Promise((resolve, reject) => {
  const request = https.request(new URL(endpoint, options.origin), {
    method: 'POST', ca: options.apiCA, signal: AbortSignal.timeout(5000),
    headers: { cookie: options.cookie, 'Content-Type': 'application/json', 'Idempotency-Key': manifest.key },
  }, response => {
    let text = '';
    response.setEncoding('utf8');
    response.on('error', reject);
    response.on('data', chunk => {
      text += chunk;
      if (text.length > 4096) {
        response.destroy(new Error('Unexpected control response'));
      }
    });
    response.on('end', () => {
      if (![200, 202].includes(response.statusCode)) {
        const err = new Error('Control request failed with HTTP ' + response.statusCode);
        err.status = response.statusCode;
        return reject(err);
      }
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new Error('Invalid control response'));
      }
    });
  });
  request.on('error', reject);
  request.end(JSON.stringify(manifest.payload));
});

const transfer = async (options, receipt, filename, progress) => {
  const credentials = grpc.credentials.createSsl(options.ca, options.key, options.cert);
  // Use the private endpoint directly. Never look up gRPC service config via DNS TXT.
  const client = new DedicatedZone(options.address, credentials, {
    'grpc.service_config_disable_resolution': 1,
    'grpc.enable_http_proxy': 0,
    'grpc.enable_retries': 0,
    'grpc.max_receive_message_length': 4096,
  });
  const metadata = new grpc.Metadata();
  metadata.set('cookie', options.cookie);
  const call = client.transfer(metadata, { deadline: Date.now() + 30000 });
  const replies = call.iterator({ destroyOnReturn: false });
  const next = async () => {
    const { value } = await replies.next();
    if (value?.version !== 1 || value.event !== EVENT || value.id !== receipt.id ||
        value.sha256 !== receipt.sha256 || !digest(value.audit_checksum)) {
      throw new Error('Unexpected transfer acknowledgement');
    }
    progress(value);
    return value;
  };
  try {
    call.write({ open_id: receipt.id });
    let result = await next();
    if (result.status === 'accepted') {
      let offset = 0;
      for await (const block of fs.createReadStream(filename, { highWaterMark: BLOCK })) {
        call.write({ block });
        offset += block.length;
        const ack = await next();
        if (ack.status !== 'receiving' || ack.received !== offset) {
          throw new Error('Invalid transfer offset');
        }
      }
      call.end({ finish_sha256: receipt.sha256 });
      result = await next();
    } else {
      call.end();
    }
    if (result.status !== 'committed' || !(await replies.next()).done) {
      throw new Error('Unconfirmed transfer');
    }
    return result;
  } finally {
    call.cancel();
    client.close();
  }
};

const upload = async (options, manifest, filename, progress = () => {}) => {
  for (let attempt = 0; ; attempt++) {
    try {
      const receipt = await submit(options, manifest);
      if (!digest(receipt.id) || receipt.sha256 !== manifest.payload.sha256) {
        throw new Error('Invalid receipt');
      }
      return await transfer(options, receipt, filename, progress);
    } catch (err) {
      const transient = err.status === 429 || err.status >= 500 ||
        [grpc.status.RESOURCE_EXHAUSTED, grpc.status.UNAVAILABLE].includes(err.code);
      if (!transient || attempt === 3) {
        throw err;
      }
      await delay(randomInt(50, 100) * (2 ** attempt));
    }
  }
};

if (require.main === module) {
  const run = async () => {
    const directory = process.env.RJ_PHI_CLIENT;
    const read = name => fs.readFileSync(path.join(directory, name));
    const options = {
      origin: process.env.RJ_PHI_ORIGIN, address: process.env.RJ_PHI_GRPC,
      cookie: process.env.RJ_PHI_COOKIE, apiCA: read('https-ca.crt'), ca: read('grpc-ca.crt'),
      key: read('client.key'), cert: read('client.crt'),
    };
    const manifest = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
    await upload(options, manifest, process.argv[3], event => console.log(JSON.stringify(event)));
  };
  run().catch(() => {
    console.error('Transfer unconfirmed. Keep the encrypted file and reuse the original manifest on retry.');
    process.exitCode = 1;
  });
}

module.exports = { submit, transfer, upload };
