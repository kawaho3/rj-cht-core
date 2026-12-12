const { DOC_TYPES, PREFIXES } = require('@medic/constants');
const contactTypes = require('@medic/contact-types-utils');
const phoneNumber = require('@medic/phone-number');
const logger = require('@medic/logger');

const config = require('../config');
const db = require('../db');
const date = require('../date');
const messages = require('./messages');
const lineage = require('@medic/lineage')(Promise, db.medic);

const VIEW = 'medic/followup_recall';
const DAY = 24 * 60 * 60 * 1000;
const FIRST_INDEXED_DAY = Date.parse('0000-01-01T00:00:00Z');
const BATCH_SIZE = 100;

const hasText = value => typeof value === 'string' && value.trim().length > 0;
const dateKey = timestamp => new Date(timestamp).toISOString().slice(0, 10);

const getRule = () => {
  const rule = config.get('followup_recall');
  if (rule?.enabled !== true) {
    return;
  }
  const { appointment_form, outcome_form, overdue_after_days, interval_days, max_reminders } = rule;
  const valid = hasText(appointment_form) && hasText(outcome_form) && appointment_form !== outcome_form &&
    (hasText(rule.message) || hasText(rule.translation_key)) &&
    Number.isSafeInteger(overdue_after_days) && overdue_after_days >= 0 &&
    Number.isSafeInteger(interval_days) && interval_days > 0 &&
    Number.isSafeInteger(max_reminders) && max_reminders > 0 &&
    Number.isSafeInteger((overdue_after_days + interval_days * max_reminders) * DAY);
  if (!valid) {
    logger.warn('Invalid followup_recall configuration');
    return;
  }
  return rule;
};

const getSlot = (report, rule, now) => {
  if (report?.type !== DOC_TYPES.DATA_RECORD ||
      report.form !== rule.appointment_form ||
      report.errors?.length ||
      !hasText(report.fields?.patient_uuid)) {
    return;
  }
  const appointmentDate = report.fields.appointment_date;
  if (typeof appointmentDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(appointmentDate)) {
    return;
  }
  const start = Date.parse(`${appointmentDate}T00:00:00Z`);
  if (!Number.isFinite(start) || dateKey(start) !== appointmentDate) {
    return;
  }
  const firstDue = start + (rule.overdue_after_days + 1) * DAY;
  const slot = Math.floor((now - firstDue) / (rule.interval_days * DAY));
  if (slot >= 0 && slot < rule.max_reminders) {
    return slot;
  }
};

const getDocument = id => db.medic.get(id).catch(err => {
  if (err.status !== 404) {
    throw err;
  }
});

const getEligiblePatient = async (report, rule) => {
  const patient = await getDocument(report.fields.patient_uuid);
  if (!patient ||
      !contactTypes.isPerson(config.getAll(), patient) ||
      patient.followup_recall_opt_in !== true ||
      patient.muted ||
      patient.date_of_death ||
      !hasText(patient.phone) ||
      !phoneNumber.validate(config.getAll(), patient.phone) ||
      !messages.isOutgoingAllowed(patient.phone)) {
    return;
  }

  const key = ['outcome', rule.outcome_form, report._id, patient._id];
  const { rows } = await db.medic.query(VIEW, {
    startkey: [...key, report.reported_date ?? 0],
    endkey: [...key, {}],
    limit: 1,
  });
  if (!rows.length) {
    return patient;
  }
};

const enqueue = async ({ report, id, slot }, rule, now) => {
  const patient = await getEligiblePatient(report, rule);
  if (!patient) {
    return;
  }
  const doc = {
    _id: id,
    type: 'reminder',
    form: rule.appointment_form,
    from: patient.phone,
    contact: lineage.minifyLineage(patient),
    reported_date: now,
    recall: { appointment_id: report._id, appointment_date: report.fields.appointment_date, slot },
  };
  const task = messages.addMessage(doc, rule, 'patient.phone', { patient });
  if (!task?.messages?.[0]?.to || !task.messages[0].message?.trim()) {
    return;
  }
  await db.medic.put(doc).catch(err => {
    if (err.status !== 409) {
      throw err;
    }
  });
};

const enqueuePage = async (rows, rule, now) => {
  const candidates = [];
  for (const { doc } of rows) {
    const slot = getSlot(doc, rule, now);
    if (slot !== undefined) {
      const id = `${PREFIXES.FOLLOWUP_RECALL}${doc._id}:${doc.fields.appointment_date}:${slot}`;
      candidates.push({ report: doc, id, slot });
    }
  }
  if (!candidates.length) {
    return;
  }
  const { rows: states } = await db.medic.allDocs({ keys: candidates.map(candidate => candidate.id) });
  for (const [index, candidate] of candidates.entries()) {
    if (states[index].error === 'not_found') {
      await enqueue(candidate, rule, now);
    }
  }
};

const execute = async isSendable => {
  const rule = getRule();
  if (!rule || !isSendable()) {
    return;
  }
  const now = date.getDate().getTime();
  const latest = Math.floor(now / DAY) * DAY - (rule.overdue_after_days + 1) * DAY;
  if (latest < FIRST_INDEXED_DAY) {
    return;
  }
  const earliest = Math.max(FIRST_INDEXED_DAY, latest - (rule.interval_days * rule.max_reminders - 1) * DAY);
  const endkey = ['appointment', rule.appointment_form, dateKey(latest), {}];
  let startkey = ['appointment', rule.appointment_form, dateKey(earliest)];
  for (;;) {
    const { rows } = await db.medic.query(VIEW, { startkey, endkey, include_docs: true, limit: BATCH_SIZE });
    const startsAtCursor = startkey.length === 4 && rows[0]?.key[2] === startkey[2] && rows[0].id === startkey[3];
    await enqueuePage(startsAtCursor ? rows.slice(1) : rows, rule, now);
    if (rows.length < BATCH_SIZE) {
      return;
    }
    startkey = rows.at(-1).key;
  }
};

const canDeliver = async doc => {
  const rule = getRule();
  if (!rule || !doc.recall?.appointment_id) {
    return false;
  }
  const report = await getDocument(doc.recall.appointment_id);
  const slot = getSlot(report, rule, date.getDate().getTime());
  if (slot === undefined || slot !== doc.recall.slot ||
      report.fields.appointment_date !== doc.recall.appointment_date) {
    return false;
  }
  const patient = await getEligiblePatient(report, rule);
  if (!patient || patient._id !== doc.contact?._id) {
    return false;
  }

  // Check the actual SMS envelope, including any forwarded or scheduled tasks.
  // A recall is created for exactly one message to the consenting patient.
  const pending = [...(doc.tasks || []), ...(doc.scheduled_tasks || [])]
    .filter(task => task.state === 'pending' || task.state === 'forwarded-to-gateway');
  if (pending.length !== 1 || pending[0].messages?.length !== 1) {
    return false;
  }
  const settings = config.getAll();
  const phone = phoneNumber.normalize(settings, patient.phone);
  return Boolean(phone && phone === phoneNumber.normalize(settings, doc.from) &&
    phone === phoneNumber.normalize(settings, pending[0].messages[0]?.to));
};

module.exports = { execute, canDeliver };
