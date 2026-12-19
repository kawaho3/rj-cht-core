const fs = require('node:fs');
const crypto = require('node:crypto');
const https = require('node:https');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { WebSocket } = require('ws');
const { check, PATH, EVENT, digest, filters } = require('../../core/fhir/fhir_r4_dhis2_interoperability_bridge_schema');
const { createCodec, apply } = require('./codec');

const maxBody = 512 * 1024;
const trustedOrigin = origin => {
  check(typeof origin === 'string' && origin.startsWith('https://') && new URL(origin).origin === origin,
    'HTTPS_REQUIRED');
};
const request = ({ origin, ca, cookie }, suffix, body, key) => new Promise((resolve, reject) => {
  trustedOrigin(origin);
  const headers = { cookie, 'Content-Type': 'application/json' };
  if (key) {
    headers['Idempotency-Key'] = key;
  }
  const req = https.request(origin + PATH + suffix, {
    method: body ? 'POST' : 'GET', ca, headers, signal: AbortSignal.timeout(5000),
  }, res => {
    let raw = '';
    res.setEncoding('utf8');
    res.on('data', chunk => {
      raw += chunk;
      if (raw.length > maxBody) {
        res.destroy(new Error('Response too large'));
      }
    });
    res.on('error', reject);
    res.on('end', () => {
      if (res.statusCode !== 200) {
        return reject(Object.assign(new Error('Bridge HTTP ' + res.statusCode), { status: res.statusCode }));
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid response'));
      }
    });
  });
  req.on('error', reject);
  req.end(body && JSON.stringify(body));
});

const send = async (options, packet) => {
  for (let n = 0; ; n++) {
    try {
      const response = await request(options, '', packet.body, packet.key);
      check(response.version === 1 && response.event === EVENT && response.id === packet.body.id &&
        response.status === 'committed' && Number.isSafeInteger(response.cursor) && response.cursor > 0 &&
        digest(response.state_checksum) && digest(response.audit_checksum), 'UNCONFIRMED');
      return response;
    } catch (err) {
      if (n === 3 || !(err.status === 429 || err.status >= 500)) {
        throw err;
      }
      await sleep(crypto.randomInt(50, 100) * (2 ** n));
    }
  }
};

// A reconnect requests only changed cells. The last verified snapshot survives transport failures.
const watch = async (options, id, initial, onUpdate, signal) => {
  trustedOrigin(options.origin);
  check(digest(id), 'INVALID_STREAM');
  let state = initial;
  const connect = () => new Promise((resolve, reject) => {
    const url = options.origin.replace(/^https:/, 'wss:') + PATH + '/' + id + '/events?since=' + (state?.cursor || 0);
    const ws = new WebSocket(url, {
      ca: options.ca, origin: options.origin, headers: { cookie: options.cookie },
      perMessageDeflate: false, maxPayload: maxBody, handshakeTimeout: 1500,
    });
    const stop = () => ws.close();
    signal.addEventListener('abort', stop, { once: true });
    ws.on('message', (bytes, binary) => {
      try {
        check(binary, 'INVALID_FRAME');
        state = apply(state, JSON.parse(bytes.toString('utf8')));
        check(state.id === id, 'INVALID_STREAM');
        onUpdate(state);
      } catch (err) {
        ws.terminate();
        reject(err);
      }
    });
    ws.on('unexpected-response', (req, res) => {
      res.resume();
      ws.terminate();
      if (res.statusCode < 500 && res.statusCode !== 429) {
        reject(new Error('Subscription denied'));
      }
    });
    ws.on('error', () => ws.terminate());
    ws.on('close', code => {
      signal.removeEventListener('abort', stop);
      if (code === 1008) {
        return reject(new Error('Subscription revoked'));
      }
      resolve();
    });
  });
  for (let attempt = 0; !signal.aborted; attempt++) {
    await connect();
    if (!signal.aborted) {
      check(attempt < 3, 'STREAM_UNAVAILABLE');
      await sleep(crypto.randomInt(50, 100) * (2 ** attempt));
    }
  }
  return state;
};

// Network commands accept only an explicit, bounded stream. They never open a caller-selected
// file for upload. A snapshot for preparing the next delta stays local.
const readInput = async marker => {
  check(marker === '-' && !process.stdin.isTTY, 'PIPE_INPUT_REQUIRED');
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    check(size <= 192 * 1024, 'INPUT_TOO_LARGE');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
};

const run = async () => {
  const [command, input, second, format] = process.argv.slice(2);
  const { RJ_FHIR_CLIENT: root, RJ_FHIR_ORIGIN: origin, RJ_FHIR_COOKIE: cookie,
    RJ_FHIR_TENANT_ID: tenant, RJ_FHIR_USER: name, RJ_FHIR_REPLICA: replica } = process.env;
  const read = file => fs.readFileSync(path.join(root, file));
  const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
  const print = data => console.log(JSON.stringify(data));
  const options = { origin, cookie, ca: read('https-ca.crt') };
  const codec = createCodec({ tenant, name, exporter: read('r08-exporter.key'), signer: read('r08.key') });
  if (command === 'push') {
    return print(await send(options, codec.verifyPacket(await readInput(input))));
  }
  if (['prepare', 'delete', 'source'].includes(command)) {
    const report = command === 'source'
      ? await request(options, '/source', filters(await readInput(input)))
      : json(input);
    const packet = codec.prepare(report, replica, second && apply(null, json(second)), command === 'delete');
    return print(packet);
  }
  const id = codec.streamId(input, second);
  if (command === 'snapshot') {
    return print(apply(null, await request(options, '/' + id)));
  }
  if (command === 'watch') {
    const controller = new AbortController();
    process.once('SIGINT', () => controller.abort());
    return watch(options, id, null, state => print(codec.decode(state, input, second, format)), controller.signal);
  }
  check(command === 'read', 'INVALID_COMMAND');
  const state = apply(null, await request(options, '/' + id));
  print(codec.decode(state, input, second, format));
};

if (require.main === module) {
  run().catch(err => {
    const status = err.status ? ' HTTP ' + err.status + '.' : '';
    console.error('Bridge operation unconfirmed.' + status + ' Retain your encrypted packet and last snapshot.');
    process.exitCode = 1;
  });
}

module.exports = { request, send, watch };
