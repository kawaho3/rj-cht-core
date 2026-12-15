const { PREFIXES } = require('@medic/constants');
const db = require('../db');
const { BadRequestError, PermissionError } = require('../errors');
const { isWorkspaceId, validateEvent } = require('./workspace-billing');

const MAX_WRITE_ATTEMPTS = 4;
const MAX_RECORDS = 100;
const MAX_TEXT_BYTES = 1024;

const notFound = () => Object.assign(new Error('Not found'), { code: 404 });
const conflict = () => Object.assign(new Error('Conflict'), { code: 409 });

const validateFields = (body, fields) => {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).length !== fields.length || !fields.every(field => Object.hasOwn(body, field))) {
    throw new BadRequestError('Invalid fields');
  }
};

const validateUsername = username => {
  if (typeof username !== 'string' || !username.trim() || username.length > 128 ||
      !username.isWellFormed() || /[/\\\p{Cc}]/u.test(username)) {
    throw new BadRequestError('Invalid username');
  }
};

const workspaceDocId = id => {
  if (!isWorkspaceId(id)) {
    throw new BadRequestError('Invalid workspace ID');
  }
  return `workspace:${id}`;
};

const getDocument = async (database, id) => {
  try {
    return await database.get(id);
  } catch (err) {
    if (err.status === 404) {
      throw notFound();
    }
    throw err;
  }
};

// CHT marks the settings inactive and removes the login in separate writes.
// Either write can finish first, including while a request is being retried.
const hasActiveAccount = async username => {
  const id = PREFIXES.COUCH_USER + username;
  const matches = (doc, type) => doc._id === id && doc.type === type && doc.name === username &&
    !doc.inactive && !doc._deleted;
  try {
    const [user, settings] = await Promise.all([db.users.get(id), db.medic.get(id)]);
    return matches(user, 'user') && matches(settings, 'user-settings');
  } catch (err) {
    if (err.status === 404) {
      return false;
    }
    throw err;
  }
};

const requireAccess = async (actor, authorized) => {
  if (!actor || !authorized || !(await hasActiveAccount(actor))) {
    throw new PermissionError('Workspace access denied');
  }
};

const hasSeat = (doc, actor) => {
  const seat = doc.members.indexOf(actor);
  return doc.subscription.status === 'active' && seat >= 0 && seat < doc.subscription.seats;
};

const metadata = (id, { owner, members, subscription }) => {
  const { status, plan, seats, version } = subscription;
  return { id, owner, members, subscription: { status, plan, seats, version } };
};

// Each workspace fits in one vault document. Re-run authorization and the change
// against the winning revision after every conflict, including concurrent billing changes.
const update = async (id, change) => {
  const key = workspaceDocId(id);
  for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
    const doc = await getDocument(db.vault, key);
    const changed = await change(doc);
    if (!changed) {
      return { doc, changed };
    }
    try {
      await db.vault.put(doc);
      return { doc, changed };
    } catch (err) {
      if (err.status !== 409) {
        throw err;
      }
    }
  }
  throw conflict();
};

const create = async body => {
  validateFields(body, ['id', 'owner']);
  const { id, owner } = body;
  const key = workspaceDocId(id);
  validateUsername(owner);
  if (!(await hasActiveAccount(owner))) {
    throw notFound();
  }
  const doc = {
    _id: key,
    owner,
    members: [owner],
    subscription: { status: 'pending', plan: null, seats: 0, version: 0 },
    records: [],
  };
  try {
    await db.vault.put(doc);
  } catch (err) {
    if (err.status === 409) {
      throw conflict();
    }
    throw err;
  }
  return metadata(id, doc);
};

const get = async (id, actor) => {
  const doc = await getDocument(db.vault, workspaceDocId(id));
  await requireAccess(actor, doc.owner === actor);
  return metadata(id, doc);
};

const addMember = async (id, actor, body) => {
  validateFields(body, ['username']);
  const { username } = body;
  validateUsername(username);
  const { doc } = await update(id, async workspace => {
    await requireAccess(actor, workspace.owner === actor && hasSeat(workspace, actor));
    if (workspace.members.includes(username)) {
      return false;
    }
    if (workspace.members.length >= workspace.subscription.seats) {
      throw conflict();
    }
    if (!(await hasActiveAccount(username))) {
      throw notFound();
    }
    workspace.members.push(username);
    return true;
  });
  return metadata(id, doc);
};

const removeMember = async (id, actor, username) => {
  validateUsername(username);
  const { doc } = await update(id, async workspace => {
    await requireAccess(actor, workspace.owner === actor);
    if (username === actor) {
      throw new PermissionError('Cannot remove owner');
    }
    const index = workspace.members.indexOf(username);
    if (index < 0) {
      return false;
    }
    workspace.members.splice(index, 1);
    return true;
  });
  return metadata(id, doc);
};

const getRecord = async (id, actor, recordId) => {
  if (!isWorkspaceId(recordId)) {
    throw new BadRequestError('Invalid record ID');
  }
  const doc = await getDocument(db.vault, workspaceDocId(id));
  await requireAccess(actor, hasSeat(doc, actor));
  const record = doc.records.find(item => item.id === recordId);
  if (!record) {
    throw notFound();
  }
  return { id: recordId, text: record.text };
};

const putRecord = async (id, actor, recordId, body) => {
  validateFields(body, ['text']);
  const { text } = body;
  if (!isWorkspaceId(recordId) || typeof text !== 'string' || !text ||
      !text.isWellFormed() || Buffer.byteLength(text) > MAX_TEXT_BYTES) {
    throw new BadRequestError('Invalid record');
  }
  const record = { id: recordId, text };
  await update(id, async doc => {
    await requireAccess(actor, hasSeat(doc, actor));
    const index = doc.records.findIndex(item => item.id === recordId);
    if (index >= 0) {
      doc.records[index] = record;
    } else {
      if (doc.records.length >= MAX_RECORDS) {
        throw conflict();
      }
      doc.records.push(record);
    }
    return true;
  });
  return record;
};

const applyEvent = async event => {
  validateEvent(event);
  const { id, workspace_id, version, plan, status, seats } = event;
  const { changed } = await update(workspace_id, doc => {
    const current = doc.subscription;
    if (version < current.version) {
      return false;
    }
    if (version === current.version) {
      if (doc.last_event_id !== id || plan !== current.plan || status !== current.status || seats !== current.seats) {
        throw conflict();
      }
      return false;
    }
    if (doc.last_event_id === id) {
      throw conflict();
    }
    doc.last_event_id = id;
    doc.subscription = { version, plan, status, seats };
    return true;
  });
  return { applied: changed };
};

module.exports = { create, get, addMember, removeMember, getRecord, putRecord, applyEvent };
