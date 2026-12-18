const sinon = require('sinon');
const { rejects } = require('node:assert/strict');
const assert = require('chai').assert;
const config = require('../../../src/config');
const logger = require('@medic/logger');
const db = require('../../../src/db');
const { stub } = require('sinon');
const outbound = require('@medic/outbound');
const infodocLib = require('@medic/infodoc');
const markForOutbound = require('../../../src/transitions/mark_for_outbound');

describe('mark for outbound', () => {
  describe('onMatch', () => {
    const RECORD_NAME = 'known_record';
    let change;
    let clock;

    beforeEach(() => {
      config.init({
        get: sinon.stub(),
        getAll: sinon.stub().returns({}),
      });
      change = {
        doc: { type: RECORD_NAME, id: 'RANDOM_UUID' },
        info: {},
      };

      sinon.stub(logger, 'error');
      sinon.stub(logger, 'info');

      sinon.stub(db.sentinel, 'put');
      sinon.stub(db.sentinel, 'get');
      stub(outbound, 'send');
    });

    afterEach(() => {
      clock?.restore();
      sinon.restore();
    });

    it('pushes docs with valid cron and relevant document and queue non due cron', () => {
      const configDoc = {
        'test-push-1': {
          relevant_to: `doc.type === '${RECORD_NAME}'`,
          cron: '* * * * *',
        },
        'test-push-2': {
          relevant_to: `doc.type === '${RECORD_NAME}'`,
          cron: 'BAD_CRON_EXPRESSION',
        },
        'test-push-3': {
          relevant_to: `doc.type === 'unknown_record'`,
        },
      };

      config.get.returns(configDoc);
      outbound.send.resolves(true);
      db.sentinel.put.resolves(true);
      db.sentinel.get.resolves({ queue: ['test-push-2'] });

      return markForOutbound
        .onMatch(change)
        .then(() => {
          assert.equal(outbound.send.callCount, 1);
          assert.deepEqual(outbound.send.args[0], [
            configDoc['test-push-1'],
            'test-push-1',
            change.doc,
            {}
          ]);
          assert.equal(db.sentinel.put.callCount, 1);
          assert.equal(db.sentinel.get.callCount, 2);
          assert.equal(logger.info.callCount, 1);
        });
    });

    it('queues crons that are not due or push attempts that failed to send', () => {
      const configDoc = {
        'test-push-1': {
          relevant_to: `doc.type === '${RECORD_NAME}'`,
          cron: '* * * * *',
        },
        'test-push-2': {
          relevant_to: `doc.type === '${RECORD_NAME}'`,
          cron: '10 1 * * *',
        },
        'test-push-3': {
          relevant_to: `doc.type === '${RECORD_NAME}'`,
        },
      };

      config.get.returns(configDoc);
      outbound.send.rejects();
      db.sentinel.get.rejects({ status: 404 });

      clock = sinon.useFakeTimers({now: new Date('2023-07-11T03:05:00+0000').getTime()});

      return markForOutbound
        .onMatch(change)
        .then(() => {
          assert.equal(outbound.send.callCount, 2);
          assert.deepEqual(outbound.send.args[0], [
            configDoc['test-push-1'],
            'test-push-1',
            change.doc,
            {}
          ]);

          assert.deepEqual(outbound.send.args[1], [
            configDoc['test-push-3'],
            'test-push-3',
            change.doc,
            {}
          ]);
          assert.equal(db.sentinel.put.callCount, 1);
          assert.equal(db.sentinel.get.callCount, 1);
          assert.equal(logger.info.callCount, 1);

          assert.equal(db.sentinel.put.args[0][0].doc_id, change.doc._id);
          assert.equal(db.sentinel.put.args[0][0].queue.length, 3);
          assert.isTrue(db.sentinel.put.args[0][0].queue.includes('test-push-1'));
          assert.isTrue(db.sentinel.put.args[0][0].queue.includes('test-push-2'));
          assert.isTrue(db.sentinel.put.args[0][0].queue.includes('test-push-3'));
        });
    });

    it('changes the pending queue only when an edit adds a new failed destination', async () => {
      change.doc = { _id: 'report', type: 'data_record', form: 'test' };
      config.get.returns({ test: { relevant_to: 'true' }, test2: { relevant_to: 'doc.secondTime' } });
      outbound.send.rejects(new Error('unavailable'));
      const existing = { _id: 'task:outbound:report', _rev: '1-a', created: 123, doc_id: 'report', queue: ['test'] };
      db.sentinel.get.resolves(existing);
      db.sentinel.put.resolves({ ok: true, rev: '2-b' });

      await markForOutbound.onMatch(change);
      sinon.assert.notCalled(db.sentinel.put);
      change.doc.secondTime = true;
      await markForOutbound.onMatch(change);
      const expanded = { ...existing, queue: ['test', 'test2'] };
      sinon.assert.calledOnceWithExactly(db.sentinel.put, expanded);
      db.sentinel.get.resolves({ ...expanded, _rev: '2-b' });
      await markForOutbound.onMatch(change);
      sinon.assert.calledOnce(db.sentinel.put);
      assert.deepEqual(outbound.send.args.map(args => args[1]), ['test', 'test', 'test2', 'test', 'test2']);
    });

    it('adds a failed webhook to the existing queue once and ignores unrelated forms', async () => {
      const webhook = { form: 'visit', destination: { type: 'webhook' } };
      change.doc = { type: 'data_record', form: 'visit', _id: 'report' };
      config.get.returns({ first: webhook, second: webhook, unrelated: { ...webhook, form: 'other' } });
      db.sentinel.get.resolves({ _id: 'task:outbound:report', _rev: '1-a', queue: ['first'] });
      outbound.send.rejects();
      await markForOutbound.onMatch(change);
      assert.deepEqual(outbound.send.args.map(args => args[1]), ['first', 'second']);
      sinon.assert.calledOnceWithExactly(db.sentinel.put, {
        _id: 'task:outbound:report', _rev: '1-a', queue: ['first', 'second']
      });
    });

    it('returns false when no relevant configs exist', () => {
      const configDoc = {
        'test-push-1': {
          relevant_to: `doc.type === 'unknown_type'`,
        },
      };

      config.get.returns(configDoc);

      return markForOutbound
        .onMatch(change)
        .then(result => {
          assert.equal(result, false);
          assert.equal(outbound.send.callCount, 0);
          assert.equal(db.sentinel.get.callCount, 0);
        });
    });

    it('handles config.get returning null for outbound config in relevantTo', () => {
      config.get.returns(null);

      return markForOutbound
        .onMatch(change)
        .then(result => {
          assert.equal(result, false);
          assert.equal(outbound.send.callCount, 0);
        });
    });

    it('retains an existing destination and queues a failed WhatsApp destination exactly once', async () => {
      change.doc = { _id: 'report', type: 'data_record', form: 'visit' };
      const wa = { relevant_to: `doc.form === 'visit'`, destination: { adapter: 'whatsapp-cloud' } };
      config.get.returns({ wa });
      outbound.send.rejects(new Error('provider unavailable'));
      const task = { _id: 'task:outbound:report', _rev: '1-a', doc_id: 'report', queue: ['existing'] };
      db.sentinel.get.onFirstCall().resolves(task);
      db.sentinel.get.onSecondCall().resolves({ ...task, _rev: '2-b', queue: ['existing', 'wa'] });
      db.sentinel.put.resolves({ rev: '2-b' });

      await markForOutbound.onMatch(change);
      await markForOutbound.onMatch(change);

      sinon.assert.calledTwice(outbound.send);
      sinon.assert.calledOnceWithExactly(db.sentinel.put, { ...task, queue: ['existing', 'wa'] });
    });

    it('re-reads a conflicting queue without resending or restoring a cleared destination', async () => {
      change.doc._id = 'report';
      config.get.returns({ wa: { relevant_to: 'true', destination: { adapter: 'whatsapp-cloud' } } });
      outbound.send.rejects();
      const task = { _id: 'task:outbound:report', _rev: '1-a', queue: ['cleared'] };
      const latest = { ...task, _rev: '2-b', queue: ['new'] };
      db.sentinel.get.onFirstCall().resolves(task);
      db.sentinel.get.onSecondCall().resolves(latest);
      db.sentinel.put.onFirstCall().rejects({ status: 409 });
      db.sentinel.put.onSecondCall().resolves({ rev: '3-c' });

      await markForOutbound.onMatch(change);

      sinon.assert.calledOnce(outbound.send);
      sinon.assert.calledTwice(db.sentinel.put);
      assert.deepEqual(db.sentinel.put.secondCall.args[0], { ...latest, queue: ['new', 'wa'] });
    });

    it('propagates persistent queue conflicts after bounded retries', async () => {
      config.get.returns({ wa: { relevant_to: 'true' } });
      outbound.send.rejects();
      db.sentinel.get.rejects({ status: 404 });
      db.sentinel.put.rejects({ status: 409 });

      await rejects(markForOutbound.onMatch(change), { status: 409 });
      sinon.assert.calledOnce(outbound.send);
      assert.equal(db.sentinel.put.callCount, 4);
    });

    it('saves completed tasks when outbound send succeeds', () => {
      const configDoc = {
        'test-push-1': {
          relevant_to: `doc.type === '${RECORD_NAME}'`,
        },
      };

      change.info = {
        doc_id: 'test-doc-id',
        completed_tasks: ['task1'],
      };

      config.get.returns(configDoc);
      outbound.send.resolves(true);
      sinon.stub(infodocLib, 'saveCompletedTasks').resolves();

      return markForOutbound
        .onMatch(change)
        .then(result => {
          assert.equal(result, false);
          assert.equal(outbound.send.callCount, 1);
          assert.deepEqual(outbound.send.args[0], [
            configDoc['test-push-1'],
            'test-push-1',
            change.doc,
            change.info,
          ]);

          assert.equal(infodocLib.saveCompletedTasks.callCount, 1);
          assert.deepEqual(infodocLib.saveCompletedTasks.args[0], [
            'test-doc-id',
            change.info,
            ['task1'],
          ]);
        });
    });

    it('throws non-404 errors from sentinel get', () => {
      const configDoc = {
        'test-push-1': {
          relevant_to: `doc.type === '${RECORD_NAME}'`,
        },
      };

      config.get.returns(configDoc);
      outbound.send.rejects(new Error('send failed'));
      db.sentinel.get.rejects({ status: 500, message: 'server error' });

      return markForOutbound
        .onMatch(change)
        .then(() => assert.fail('Should have thrown'))
        .catch(err => {
          assert.equal(err.status, 500);
        });
    });
  });

  describe('filter', () => {
    it('returns true when outbound config has entries', () => {
      config.get.returns({ 'push-1': {} });
      assert.isTrue(markForOutbound.filter({}));
    });

    it('returns false when outbound config is empty', () => {
      config.get.returns({});
      assert.isFalse(markForOutbound.filter({}));
    });

    it('returns false when outbound config is undefined', () => {
      config.get.returns(undefined);
      assert.isFalse(markForOutbound.filter({}));
    });
  });
});
