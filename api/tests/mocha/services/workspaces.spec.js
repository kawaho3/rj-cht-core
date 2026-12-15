const { expect } = require('chai');
const sinon = require('sinon');
const db = require('../../../src/db');
const service = require('../../../src/services/workspaces');

describe('Workspaces', () => {
  const workspace = { id: 'east', owner: 'alice' };
  const event = (version, changes = {}) => ({
    id: `evt_${version}`, workspace_id: 'east', version, plan: 'team', status: 'active', seats: 2, ...changes
  });
  const rejected = async (promise, code) => {
    const error = await expect(promise).to.be.rejected;
    expect(error).to.be.an('error').with.property('code', code);
  };
  const activate = async (changes = {}) => {
    await service.create(workspace);
    await service.applyEvent(event(1, changes));
  };
  const add = username => service.addMember('east', 'alice', { username });
  const write = (actor, text) => service.putRecord('east', actor, 'visit', { text });
  const read = actor => service.getRecord('east', actor, 'visit');
  const conflictWith = competingWrite => {
    db.vault.put.resetHistory();
    db.vault.put.onFirstCall().callsFake(async () => {
      await competingWrite();
      throw { status: 409 };
    });
  };

  beforeEach(() => {
    sinon.stub(db.users, 'get').rejects({ status: 404 });
    sinon.stub(db.medic, 'get').rejects({ status: 404 });
    for (const name of ['alice', 'bob', 'cara', 'inactive']) {
      const id = `org.couchdb.user:${name}`;
      db.users.get.withArgs(id).resolves({
        _id: id, type: 'user', name, roles: ['chw'], inactive: name === 'inactive'
      });
      db.medic.get.withArgs(id).resolves({ _id: id, type: 'user-settings', name });
    }

    // Return independent snapshots and enforce CouchDB revision checks on competing writes.
    const docs = new Map();
    let revision = 0;
    sinon.stub(db.vault, 'get').callsFake(id => docs.has(id) ?
      Promise.resolve(structuredClone(docs.get(id))) : Promise.reject({ status: 404 }));
    sinon.stub(db.vault, 'put').callsFake(doc => {
      if (doc._rev !== docs.get(doc._id)?._rev) {
        return Promise.reject({ status: 409 });
      }
      const rev = String(++revision);
      docs.set(doc._id, { ...structuredClone(doc), _rev: rev });
      return Promise.resolve({ ok: true, id: doc._id, rev });
    });
  });

  afterEach(() => sinon.restore());

  it('reserves the first seat for the owner and requires activation before use', async () => {
    expect(await service.create(workspace)).to.deep.equal({
      ...workspace, members: ['alice'], subscription: { status: 'pending', plan: null, seats: 0, version: 0 }
    });
    await rejected(service.create({ id: 'east', owner: 'bob' }), 409);
    await rejected(add('bob'), 403);
    await rejected(write('alice', 'visit'), 403);
    await rejected(read('alice'), 403);
    await rejected(service.removeMember('east', 'alice', 'alice'), 403);
    expect((await service.get('east', 'alice')).members).to.deep.equal(['alice']);
  });

  it('requires existing active accounts for provisioning and membership', async () => {
    await rejected(service.create({ id: 'east', owner: 'unknown' }), 404);
    await rejected(service.create({ id: 'east', owner: 'inactive' }), 404);
    await activate();
    await rejected(add('unknown'), 404);
    await rejected(add('inactive'), 404);
    expect((await add('bob')).members).to.deep.equal(['alice', 'bob']);
  });

  it('rejects enrollment when CHT user settings are inactive or missing despite a valid login', async () => {
    const id = 'org.couchdb.user:bob';
    db.medic.get.withArgs(id).resolves({ _id: id, type: 'user-settings', name: 'bob', inactive: true });
    await rejected(service.create({ id: 'east', owner: 'bob' }), 404);
    await activate();
    await rejected(add('bob'), 404);
    db.medic.get.withArgs(id).rejects({ status: 404 });
    await rejected(add('bob'), 404);
    expect((await service.get('east', 'alice')).members).to.deep.equal(['alice']);
  });

  it('denies inactive members and owners even if their sessions have not expired', async () => {
    await activate();
    await add('bob');
    await write('bob', 'original');
    const id = 'org.couchdb.user:bob';
    db.medic.get.withArgs(id).resolves({ _id: id, type: 'user-settings', name: 'bob', inactive: true });
    await rejected(read('bob'), 403);
    await rejected(write('bob', 'disabled'), 403);
    expect((await read('alice')).text).to.equal('original');
    db.users.get.withArgs('org.couchdb.user:alice').rejects({ status: 404 });
    await rejected(service.get('east', 'alice'), 403);
    await rejected(service.removeMember('east', 'alice', 'bob'), 403);
    await rejected(add('cara'), 403);
    await rejected(read('alice'), 403);
  });

  it('rechecks the account after a write conflict and fails closed on a settings outage', async () => {
    await activate();
    await add('bob');
    await write('alice', 'original');
    const account = db.medic.get.withArgs('org.couchdb.user:bob');
    conflictWith(() => account.rejects({ status: 404 }));
    await rejected(write('bob', 'stale'), 403);
    account.rejects(new Error('settings unavailable'));
    await expect(write('bob', 'unverified')).to.be.rejectedWith('settings unavailable');
    expect((await read('alice')).text).to.equal('original');
  });

  it('does not provision a missing workspace through reads, writes or subscription events', async () => {
    await rejected(service.get('east', 'alice'), 404);
    await rejected(write('alice', 'visit'), 404);
    await rejected(service.applyEvent(event(1)), 404);
    expect(db.vault.put).not.to.have.been.called;
  });

  it('propagates storage failures without provisioning or changing the workspace', async () => {
    const unavailable = new Error('unavailable');
    db.vault.put.onFirstCall().rejects(unavailable);
    await expect(service.create(workspace)).to.be.rejectedWith(unavailable);
    await activate();
    db.vault.put.resetHistory();
    db.users.get.withArgs('org.couchdb.user:bob').rejects(unavailable);
    await expect(add('bob')).to.be.rejectedWith(unavailable);
    db.vault.get.rejects(unavailable);
    await expect(write('alice', 'visit')).to.be.rejectedWith(unavailable);
    expect(db.vault.put).not.to.have.been.called;
  });

  it('keeps identical record IDs separate and denies outsiders before looking up records', async () => {
    await activate();
    await service.create({ id: 'west', owner: 'bob' });
    await service.applyEvent(event(1, { workspace_id: 'west', id: 'west_1' }));
    expect(await write('alice', 'east note')).to.deep.equal({ id: 'visit', text: 'east note' });
    await service.putRecord('west', 'bob', 'visit', { text: 'west note' });

    await rejected(read('bob'), 403);
    await rejected(read('Alice'), 403);
    await rejected(write('bob', 'overwrite'), 403);
    await rejected(service.getRecord('west', 'alice', 'unknown'), 403);
    await rejected(service.getRecord('west', 'bob', 'unknown'), 404);
    expect(await read('alice')).to.deep.equal({ id: 'visit', text: 'east note' });
    expect(await service.getRecord('west', 'bob', 'visit')).to.deep.equal({ id: 'visit', text: 'west note' });
  });

  it('lets members collaborate without disclosing the roster or granting membership controls', async () => {
    await activate();
    await add('bob');
    await write('bob', 'shared note');
    expect((await read('alice')).text).to.equal('shared note');
    db.users.get.resetHistory();
    await rejected(service.get('east', 'bob'), 403);
    await rejected(service.addMember('east', 'bob', { username: 'cara' }), 403);
    expect(db.users.get).not.to.have.been.called;
    await rejected(service.removeMember('east', 'bob', 'bob'), 403);
    await rejected(service.removeMember('east', 'alice', 'alice'), 403);
    expect(await service.get('east', 'alice')).to.deep.equal({
      ...workspace, members: ['alice', 'bob'], subscription: { version: 1, plan: 'team', seats: 2, status: 'active' }
    });
  });

  it('honors seat order across downgrades and releases a seat only once', async () => {
    await activate({ seats: 3 });
    await add('bob');
    await add('cara');
    await write('cara', 'shared');
    await service.applyEvent(event(2));
    expect((await read('bob')).text).to.equal('shared');
    await rejected(read('cara'), 403);
    await rejected(write('cara', 'change'), 403);
    await service.removeMember('east', 'alice', 'bob');
    await service.removeMember('east', 'alice', 'bob');
    await rejected(read('bob'), 403);
    expect((await read('cara')).text).to.equal('shared');
    expect((await add('cara')).members).to.deep.equal(['alice', 'cara']);
    await rejected(add('bob'), 409);
    await service.applyEvent(event(3, { plan: 'solo', seats: 1 }));
    await rejected(read('cara'), 403);
    expect((await read('alice')).text).to.equal('shared');
    await service.applyEvent(event(4));
    expect((await read('cara')).text).to.equal('shared');
  });

  it('suspends access while allowing the owner to remove members before reactivation', async () => {
    await activate();
    await add('bob');
    await write('bob', 'retained');
    await service.applyEvent(event(2, { status: 'past_due' }));
    await rejected(read('alice'), 403);
    await rejected(write('bob', 'changed'), 403);
    await service.applyEvent(event(3, { status: 'canceled' }));
    await rejected(read('bob'), 403);
    expect((await service.get('east', 'alice')).subscription.status).to.equal('canceled');
    await service.removeMember('east', 'alice', 'bob');
    await rejected(add('cara'), 403);
    await service.applyEvent(event(4));
    await rejected(read('bob'), 403);
    expect((await read('alice')).text).to.equal('retained');
  });

  it('applies a snapshot once even with simultaneous deliveries, gaps and stale retries', async () => {
    await activate();
    const latest = event(4, { status: 'canceled' });
    const replies = await Promise.all([service.applyEvent(latest), service.applyEvent(latest)]);
    expect(replies).to.have.deep.members([{ applied: true }, { applied: false }]);
    db.vault.put.resetHistory();
    expect(await service.applyEvent(latest)).to.deep.equal({ applied: false });
    expect(await service.applyEvent(event(2))).to.deep.equal({ applied: false });
    await rejected(service.applyEvent(event(4)), 409);
    await rejected(service.applyEvent({ ...latest, id: 'different_id' }), 409);
    await rejected(service.applyEvent(event(5, { id: latest.id })), 409);
    expect(db.vault.put).not.to.have.been.called;
    expect((await service.get('east', 'alice')).subscription.status).to.equal('canceled');
  });

  it('discards an active snapshot that became stale during a conflicting update', async () => {
    await activate();
    conflictWith(() => service.applyEvent(event(3, { status: 'canceled' })));
    expect(await service.applyEvent(event(2))).to.deep.equal({ applied: false });
    await rejected(write('alice', 'visit'), 403);
    expect((await service.get('east', 'alice')).subscription.version).to.equal(3);
  });

  it('does not acknowledge a failed save or consume its event version', async () => {
    await activate();
    const upgrade = event(2, { seats: 5 });
    db.vault.put.resetHistory();
    db.vault.put.onFirstCall().rejects(new Error('unavailable'));
    await expect(service.applyEvent(upgrade)).to.be.rejected;
    expect((await service.get('east', 'alice')).subscription.version).to.equal(1);
    expect(await service.applyEvent(upgrade)).to.deep.equal({ applied: true });
    expect((await service.get('east', 'alice')).subscription.seats).to.equal(5);
  });

  it('does not oversubscribe the last seat on competing additions', async () => {
    await activate();
    const results = await Promise.allSettled([add('bob'), add('cara')]);
    expect(results.filter(r => r.status === 'fulfilled')).to.have.length(1);
    expect(results.find(r => r.status === 'rejected').reason.code).to.equal(409);
    expect((await service.get('east', 'alice')).members).to.have.length(2);
  });

  it('rechecks membership if removal wins a race against a record update', async () => {
    await activate();
    await add('bob');
    await write('alice', 'original');
    conflictWith(() => service.removeMember('east', 'alice', 'bob'));
    await rejected(write('bob', 'unauthorized'), 403);
    expect((await read('alice')).text).to.equal('original');
  });

  it('rechecks subscription status if cancellation wins a race for a seat', async () => {
    await activate();
    conflictWith(() => service.applyEvent(event(2, { status: 'canceled' })));
    await rejected(add('bob'), 403);
    expect((await service.get('east', 'alice')).members).to.deep.equal(['alice']);
  });

  it('bounds retries on persistent revision conflicts', async () => {
    await activate();
    db.vault.put.resetHistory();
    db.vault.put.rejects({ status: 409 });
    await rejected(add('bob'), 409);
    expect(db.vault.put.callCount).to.equal(4);
    expect((await service.get('east', 'alice')).members).to.deep.equal(['alice']);
  });

  it('rejects malformed IDs, unwanted fields and oversized UTF-8 text', async () => {
    await rejected(service.create({ ...workspace, members: ['cara'] }), 400);
    await activate();
    await rejected(service.get('../east', 'alice'), 400);
    await rejected(service.getRecord('east', 'alice', 'a'.repeat(65)), 400);
    await rejected(service.putRecord('east', 'alice', 'a/b', { text: 'hello' }), 400);
    await rejected(service.putRecord('east', 'alice', 'visit', { text: 'hello', owner: 'bob' }), 400);
    await rejected(service.addMember('east', 'alice', { username: 'bob', role: 'owner' }), 400);
    await rejected(add('a/b'), 400);
    await rejected(add('bob\n'), 400);
    await rejected(add('x'.repeat(129)), 400);
    await rejected(write('alice', ''), 400);
    await rejected(write('alice', 'é'.repeat(513)), 400);
    await write('alice', 'é'.repeat(512));
    expect((await read('alice')).text).to.equal('é'.repeat(512));
  });

  it('rejects invalid plan limits before granting access', async () => {
    await service.create(workspace);
    db.vault.put.resetHistory();
    await rejected(service.applyEvent(event(1, { plan: 'solo', seats: 2 })), 400);
    await rejected(service.applyEvent(event(1, { seats: 26 })), 400);
    expect(db.vault.put).not.to.have.been.called;
    await rejected(write('alice', 'visit'), 403);
  });

  it('limits records while keeping existing entries editable at capacity', async () => {
    await activate();
    await rejected(service.getRecord('east', 'alice', 'constructor'), 404);
    await service.putRecord('east', 'alice', 'constructor', { text: 'first' });
    for (let i = 1; i < 100; i++) {
      await service.putRecord('east', 'alice', String(i), { text: 'note' });
    }
    await rejected(write('alice', 'overflow'), 409);
    await service.putRecord('east', 'alice', 'constructor', { text: 'updated' });
    expect((await service.getRecord('east', 'alice', 'constructor')).text).to.equal('updated');
  });
});
