const { expect } = require('chai');
const sinon = require('sinon');
const config = require('../../../src/config');
const db = require('../../../src/db');

describe('Overdue follow-up recall', () => {
  const appointment = {
    _id: 'appointment-1',
    type: 'data_record',
    form: 'appointment',
    reported_date: 100,
    fields: { appointment_date: '2026-12-06', patient_uuid: 'patient-1' },
  };
  const patient = { _id: 'patient-1', type: 'person', phone: '+12025550101', followup_recall_opt_in: true };
  const expectedId = 'followup-recall:appointment-1:2026-12-06:0';
  let rule;
  let queue;
  let isSendable;
  let date;
  let recall;

  beforeEach(() => {
    rule = {
      enabled: true,
      appointment_form: 'appointment',
      outcome_form: 'outcome',
      overdue_after_days: 1,
      interval_days: 2,
      max_reminders: 2,
      message: 'Please contact your clinic.',
    };
    config.init({
      get: sinon.stub().withArgs('followup_recall').returns(rule),
      getAll: sinon.stub().returns({}),
    });
    date = require('../../../src/date');
    recall = require('../../../src/lib/followup-recall');
    isSendable = sinon.stub().returns(true);
    queue = new Map();
    sinon.stub(date, 'getDate').returns(new Date('2026-12-09T18:00:00Z'));
    sinon.stub(db.medic, 'query').callsFake((_view, options) => Promise.resolve({
      rows: options.startkey[0] === 'outcome' ? [] : [{ id: appointment._id, doc: appointment }],
    }));
    sinon.stub(db.medic, 'get').withArgs(appointment._id).resolves(appointment);
    db.medic.get.withArgs(patient._id).resolves(patient);
    sinon.stub(db.medic, 'allDocs').callsFake(({ keys }) => Promise.resolve({
      rows: keys.map(key => queue.has(key) ? { key, value: {} } : { key, error: 'not_found' }),
    }));
    sinon.stub(db.medic, 'put').callsFake(doc => Promise.resolve(queue.set(doc._id, doc)));
  });

  afterEach(() => sinon.restore());

  it('does no database work until explicitly enabled and the send window is open', async () => {
    rule.enabled = false;
    await recall.execute(isSendable);
    expect(isSendable.called).to.equal(false);
    rule.enabled = true;
    isSendable.returns(false);
    await recall.execute(isSendable);
    expect(db.medic.query.called).to.equal(false);
  });

  it('fails closed when the configured cadence is invalid', async () => {
    rule.interval_days = 0;
    await recall.execute(isSendable);
    expect(db.medic.query.called).to.equal(false);
  });

  it('queues a single SMS per interval and stops at the configured cap', async () => {
    await recall.execute(isSendable);
    await recall.execute(isSendable);
    expect(db.medic.put.callCount).to.equal(1);
    expect(queue.get(expectedId).tasks[0]).to.include({ state: 'pending' });
    expect(queue.get(expectedId).tasks[0].messages[0]).to.include({
      to: patient.phone,
      message: rule.message,
    });
    expect(db.medic.query.firstCall.args[1]).to.deep.include({
      startkey: ['appointment', 'appointment', '2026-12-04'],
      endkey: ['appointment', 'appointment', '2026-12-07', {}],
    });
    date.getDate.returns(new Date('2026-12-10T00:00:00Z'));
    await recall.execute(isSendable);
    expect(queue.has('followup-recall:appointment-1:2026-12-06:1')).to.equal(true);
    date.getDate.returns(new Date('2026-12-12T00:00:00Z'));
    await recall.execute(isSendable);
    expect(db.medic.put.callCount).to.equal(2);
  });

  it('leaves future appointments, opted-out patients and completed visits alone', async () => {
    date.getDate.returns(new Date('2026-12-07T23:59:59Z'));
    await recall.execute(isSendable);
    expect(db.medic.get.called).to.equal(false);

    date.getDate.returns(new Date('2026-12-09T18:00:00Z'));
    db.medic.get.withArgs(patient._id).resolves({ ...patient, followup_recall_opt_in: false });
    await recall.execute(isSendable);
    expect(db.medic.query.args.some(([, options]) => options.startkey[0] === 'outcome')).to.equal(false);

    db.medic.get.withArgs(patient._id).resolves(patient);
    const outcomeKey = ['outcome', 'outcome', appointment._id, patient._id];
    db.medic.query.withArgs('medic/followup_recall', {
      startkey: [...outcomeKey, appointment.reported_date], endkey: [...outcomeKey, {}], limit: 1,
    })
      .resolves({ rows: [{ id: 'outcome-1' }] });
    await recall.execute(isSendable);
    expect(db.medic.put.called).to.equal(false);
  });

  it('treats a competing write for the same appointment interval as already queued', async () => {
    db.medic.put.rejects({ status: 409 });
    await recall.execute(isSendable);
    expect(db.medic.put.firstCall.args[0]._id).to.equal(expectedId);
  });

  it('only indexes dated terminal outcomes and skips invalid reports', () => {
    const fs = require('fs');
    const vm = require('vm');
    const file = require.resolve('../../../../../ddocs/medic-db/medic/views/followup_recall/map.js');
    const emit = sinon.spy();
    const map = vm.runInNewContext('(' + fs.readFileSync(file, 'utf8') + ')', { emit });
    const fields = { appointment_id: appointment._id, patient_uuid: patient._id };
    const doc = { type: 'data_record', form: 'outcome', reported_date: 123 };
    for (const outcome of ['pending', 'completed', 'cancelled']) {
      map({ ...doc, fields: { ...fields, outcome } });
    }
    map({ ...doc, fields: { ...fields, outcome: 'completed' }, errors: [{ code: 'invalid' }] });
    map({ ...doc, fields: { ...fields, outcome: 'completed' }, reported_date: undefined });
    expect(emit.callCount).to.equal(2);
    expect(emit.firstCall.args[0]).to.deep.equal(['outcome', 'outcome', appointment._id, patient._id, 123]);
  });

  it('rejects changed, additional or malformed recipients even when the patient still consents', async () => {
    await recall.execute(isSendable);
    const queued = queue.get(expectedId);
    const task = queued.tasks[0];
    const message = task.messages[0];
    message.to = '+1 (202) 555-0101';
    expect(await recall.canDeliver(queued)).to.equal(true);
    task.state = 'forwarded-to-gateway';
    message.to = '+12025550199';
    expect(await recall.canDeliver(queued)).to.equal(false);
    message.to = patient.phone;
    task.messages.push({ ...message, to: '+12025550199' });
    expect(await recall.canDeliver(queued)).to.equal(false);
    task.messages.pop();
    queued.scheduled_tasks = [{ state: 'pending', messages: [{ ...message }] }];
    expect(await recall.canDeliver(queued)).to.equal(false);
    queued.scheduled_tasks = [];
    message.to = 'invalid';
    expect(await recall.canDeliver(queued)).to.equal(false);
  });

  it('rechecks the appointment, consent and destination before gateway handoff', async () => {
    await recall.execute(isSendable);
    const queued = queue.get(expectedId);
    expect(await recall.canDeliver(queued)).to.equal(true);

    db.medic.get.withArgs(patient._id).resolves({ ...patient, phone: '+12025550102' });
    expect(await recall.canDeliver(queued)).to.equal(false);
    db.medic.get.withArgs(patient._id).resolves({ ...patient, followup_recall_opt_in: false });
    expect(await recall.canDeliver(queued)).to.equal(false);

    db.medic.get.withArgs(patient._id).resolves(patient);
    const outcomeKey = ['outcome', 'outcome', appointment._id, patient._id];
    db.medic.query.withArgs('medic/followup_recall', {
      startkey: [...outcomeKey, appointment.reported_date], endkey: [...outcomeKey, {}], limit: 1,
    })
      .resolves({ rows: [{ id: 'outcome-1' }] });
    expect(await recall.canDeliver(queued)).to.equal(false);
    db.medic.get.withArgs(appointment._id).rejects({ status: 404 });
    expect(await recall.canDeliver(queued)).to.equal(false);
  });
});
