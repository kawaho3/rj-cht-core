const { createHash, randomInt, randomUUID } = require('node:crypto');
const { createReadStream } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { BLOCK, fail } = require('./dedicated_hipaa_phi_isolated_vpc_zone_schema');

const unavailable = () => Object.assign(new Error('Zone provider unavailable'), { status: 503 });

const PROVIDER_TIMEOUT = 350;
const deadline = async (promise, ms = PROVIDER_TIMEOUT) => {
  let timer;
  try {
    return await Promise.race([promise, new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(unavailable()), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
};

// Filesystem work may outlive the RPC. Notify the caller promptly, but keep ownership of the
// handle and the transfer slot until the operation settles and the vault's finally blocks run.
const watchArchive = async (operation, rejectCaller) => {
  let expired = false;
  let timer;
  const arm = () => {
    timer = setTimeout(() => {
      expired = true;
      rejectCaller(unavailable());
    }, PROVIDER_TIMEOUT);
  };
  const check = () => {
    if (expired) {
      throw unavailable();
    }
  };
  // Frame reads, acknowledgements and authorization have their own deadlines.
  const pause = async action => {
    clearTimeout(timer);
    check();
    try {
      return await action();
    } finally {
      arm();
    }
  };
  arm();
  try {
    await operation(pause);
    check();
  } finally {
    clearTimeout(timer);
  }
};

// Count outstanding I/O until it really settles, including requests that timed out.
const createAdapter = (db, forms) => {
  let failures = [];
  let probeAfter = 0;
  let active = 0;

  const invoke = operation => {
    if (active >= 128) {
      throw unavailable();
    }
    active++;
    return deadline(Promise.resolve().then(operation).finally(() => active--));
  };

  const call = async operation => {
    const start = Date.now();
    if (probeAfter) {
      if (start < probeAfter) {
        throw unavailable();
      }
      probeAfter = start + 15000;
      await invoke(() => db.sentinel.info());
      failures = [];
      probeAfter = 0;
    }

    for (let attempt = 0; ; attempt++) {
      try {
        return await invoke(operation);
      } catch (err) {
        if (err.status !== 429 && !(err.status >= 500 && err.status <= 599)) {
          throw err;
        }
        const now = Date.now();
        failures = failures.filter(time => now - time < 30000);
        failures.push(now);
        if (failures.length >= 5) {
          probeAfter = now + 15000;
        }
        if (probeAfter || attempt === 3 || now - start >= 300) {
          throw unavailable();
        }
        await sleep(randomInt(5, 15) * (2 ** attempt));
      }
    }
  };

  const checkForm = async payload => {
    const form = await call(() => db.medic.get('form:' + payload.form_id)).catch(err => {
      if (err.status === 404) {
        fail(409, 'FORM_CHANGED');
      }
      throw err;
    });
    if (form.type !== 'form' || form._rev !== payload.form_rev || !forms.getXFormAttachmentName(form)) {
      fail(409, 'FORM_CHANGED');
    }
  };

  return {
    checkForm,
    read: id => call(() => db.sentinel.get(id)),
    write: doc => call(() => db.sentinel.put(doc)),
  };
};

// Store only encrypted bytes, outside CouchDB and outside the web root. An atomic hard link
// publishes a whole file without replacing a concurrent writer's result.
const createVault = root => {
  const target = id => path.join(root, id + '.mls');

  const verify = async job => {
    const hash = createHash('sha256');
    let count = 0;
    for await (const block of createReadStream(target(job.id), { highWaterMark: BLOCK })) {
      count += block.length;
      if (count > job.payload_json.bytes) {
        fail(500, 'ARCHIVE_INTEGRITY');
      }
      hash.update(block);
    }
    if (count !== job.payload_json.bytes || hash.digest('hex') !== job.payload_json.sha256) {
      fail(500, 'ARCHIVE_INTEGRITY');
    }
  };

  const stage = async (job, transfer, beforePublish) => {
    const temporary = path.join(root, randomUUID() + '.part');
    const file = await fs.open(temporary, 'wx', 0o600);
    try {
      try {
        await transfer(block => file.writeFile(block));
        await file.sync();
      } finally {
        await file.close();
      }
      // Recheck access after potentially slow disk I/O, immediately before publishing.
      await beforePublish();
      try {
        await fs.link(temporary, target(job.id));
      } catch (err) {
        if (err.code !== 'EEXIST') {
          throw err;
        }
        // Recovery after a crash between publishing the immutable file and confirming the receipt.
        await verify(job);
      }
      const directory = await fs.open(root, 'r');
      try {
        await directory.sync();
      } finally {
        await directory.close();
      }
    } finally {
      await fs.unlink(temporary);
    }
  };

  return { stage, verify };
};

module.exports = { createAdapter, createVault, deadline, watchArchive, unavailable };
