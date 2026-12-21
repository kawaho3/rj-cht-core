const { EVENT, TYPE, MAX_REPLICAS, MAX_VALUES, fail, check, parse, hash, mac, uuid, digest, compare, stateHash } =
  require('./fhir_r4_dhis2_interoperability_bridge_schema');
const { unavailable } = require('./fhir_r4_dhis2_interoperability_bridge_adapter');

const empty = () => ({ clock: {}, frontiers: {}, entries: [], changed: {} });

// The sum of the observed vector is a logical clock. It increases for every causal successor.
// Break concurrent ties by replica ID, never by wall time, arrival order or CouchDB revision.
const reconcile = (previous, delta, cursor) => {
  const { replica, clock, changes } = delta;
  check(uuid(replica) && Object.hasOwn(clock, replica) && Object.keys(clock).every(uuid), 'INVALID_CLOCK');
  const seen = previous.clock;
  const tick = clock[replica];
  if (tick !== (seen[replica] || 0) + 1 || Object.keys(clock).some(k => k !== replica && clock[k] > (seen[k] || 0))) {
    fail(409, 'CLOCK_CONFLICT');
  }
  const last = previous.frontiers[replica] || {};
  if (Object.keys(last).some(k => (clock[k] || 0) < last[k])) {
    fail(409, 'CLOCK_REGRESSION');
  }
  // Use maps for externally supplied keys. Only convert to JSON records at the storage boundary.
  const joined = new Map(Object.entries(seen)).set(replica, tick);
  check(joined.size <= MAX_REPLICAS, 'REPLICA_LIMIT');
  const frontiers = new Map(Object.entries(previous.frontiers)).set(replica, clock);
  const time = Object.values(clock).reduce((sum, value) => sum + value, 0);
  const values = new Map(previous.entries.map(cell => [cell.tag, cell]));
  const changed = new Map(Object.entries(previous.changed));
  for (const { tag, box } of changes) {
    check(digest(tag));
    const old = values.get(tag);
    if (!old || old.time < time || (old.time === time && old.replica < replica)) {
      values.set(tag, { tag, box, time, replica, tick });
      changed.set(tag, cursor);
    }
  }
  // Keep a stamped tombstone for each deletion so an offline replica cannot resurrect an old value.
  check(values.size <= MAX_VALUES, 'VALUE_LIMIT');
  return {
    clock: Object.fromEntries(joined), frontiers: Object.fromEntries(frontiers),
    entries: [...values.values()].sort(compare), changed: Object.fromEntries(changed),
  };
};

const receipt = doc => ({
  version: 1, event: EVENT, id: doc.id, status: doc.status, cursor: doc.cursor,
  state_checksum: doc.state_checksum, audit_checksum: doc.audit_checksum,
});

// Latest winner per tag is a compact delta for any prior cursor, including reconnects after journal eviction.
const project = (doc, since) => {
  if (since > doc.cursor) {
    fail(409, 'CURSOR_AHEAD');
  }
  const { clock, entries, changed } = doc.payload_json;
  return {
    ...receipt(doc), kind: since ? 'delta' : 'snapshot', from: since, clock,
    entries: since ? entries.filter(cell => changed[cell.tag] > since) : entries,
  };
};

const createService = (config, store, notify) => {
  const address = (actor, id) => 'fhir:' + actor.owner + ':' + id;
  const checksum = doc => mac(config.secret, [
    EVENT, doc._id, doc.tenant_id, doc.id, doc.type, doc.idempotency_key, doc.status, doc.cursor, doc.payload_json,
    doc.state_checksum, doc.previous, doc.request_hash, doc.replays,
  ]);

  const verify = (actor, id, doc) => {
    if (doc._id !== address(actor, id) || doc.type !== TYPE || doc.id !== id || doc.tenant_id !== config.tenant) {
      fail(404, 'NOT_FOUND');
    }
    if (doc.audit_checksum !== checksum(doc)) {
      fail(500, 'AUDIT_INTEGRITY');
    }
    return doc;
  };

  const read = async (actor, id) => {
    if (!digest(id)) {
      fail(404, 'NOT_FOUND');
    }
    const doc = await store.read(address(actor, id)).catch(err => {
      if (err.status === 404) {
        fail(404, 'NOT_FOUND');
      }
      throw err;
    });
    return verify(actor, id, doc);
  };

  const commit = async (actor, key, body, reauthorize) => {
    const delta = parse(config, actor, key, body);
    const { id } = delta;
    const requestHash = hash(delta);
    for (let attempt = 0; attempt < 6; attempt++) {
      const old = await read(actor, id).catch(err => {
        if (err.bridgeStatus !== 404) {
          throw err;
        }
      });
      // Only evict a receipt when appending a new commit. A retry can still address the oldest one.
      const history = old ? [
        ...old.replays,
        { key: old.idempotency_key, request_hash: old.request_hash, receipt: receipt(old) },
      ] : [];
      const replay = history.find(item => item.key === key);
      if (replay) {
        if (replay.request_hash !== requestHash) {
          fail(409, 'IDEMPOTENCY_CONFLICT');
        }
        return replay.receipt;
      }
      const cursor = (old?.cursor || 0) + 1;
      const payload = reconcile(old?.payload_json || empty(), delta, cursor);
      const next = {
        _id: address(actor, id), type: TYPE, id, tenant_id: config.tenant, idempotency_key: key,
        status: 'committed', cursor, payload_json: payload, previous: old?.audit_checksum || null,
        request_hash: requestHash, replays: history.slice(-64),
        state_checksum: stateHash(id, payload.clock, payload.entries),
      };
      if (old) {
        next._rev = old._rev;
      }
      next.audit_checksum = checksum(next);
      // The database revision can change while a permission is withdrawn.
      // Check again on each new write attempt, including a CAS retry.
      if ((await reauthorize()).owner !== actor.owner) {
        fail(403, 'ACCESS_CHANGED');
      }
      try {
        const result = await store.write(next);
        if (!result?.ok || !result.rev) {
          throw unavailable();
        }
      } catch (err) {
        if (err.status === 409) {
          continue;
        }
        throw err;
      }
      notify(next);
      return receipt(next);
    }
    throw unavailable();
  };

  return { commit, read, verify, address };
};

module.exports = { createService, project, reconcile };
