const utils = require('@utils');
const { CONTACT_TYPES } = require('@medic/constants');
const userFactory = require('@factories/cht/users/users');
const placeFactory = require('@factories/cht/contacts/place');
const personFactory = require('@factories/cht/contacts/person');

const password = 'passwordSUP3RS3CR37!';

// Abort the client well before couchdb gives up on its (stopped) nouveau connection.
const ABORT_AFTER_MS = 2000;
// couchdb waits up to ~60s for nouveau, so the stray server-side chain can resolve any time within
// that window after nouveau is restarted. Poll long enough to be sure the count was never written.
const WATCH_MS = 65000;
const POLL_INTERVAL_MS = 2000;

const replicationGetIds = (username, timeout = ABORT_AFTER_MS) => utils.request({
  path: '/api/v1/replication/get-ids',
  auth: { username, password },
  signal: AbortSignal.timeout(timeout),
});

const facility = placeFactory.place().build({ type: CONTACT_TYPES.DISTRICT_HOSPITAL });
const mathilPlace = placeFactory.place().build({
  type: CONTACT_TYPES.HEALTH_CENTER,
  parent: { _id: facility._id },
  place_id: 'shortcode:mathilville'
});
const mathilContact = personFactory.build({
  role: 'chw',
  parent: { _id: mathilPlace._id, parent: { _id: facility._id } },
  name: 'Mathil',
  patient_id: 'shortcode:user:mathil'
});
const mathilUser = userFactory.build({
  username: 'mathil', password, place: mathilPlace._id, contact: mathilContact._id,
});

const countLogId = (username) => `replication-count-${username}`;

const hasCountLog = async (username) => {
  try {
    await utils.logsDb.get(countLogId(username));
    return true;
  } catch (err) {
    if (err.status === 404) {
      return false;
    }
    throw err;
  }
};

// Run in the dedicated replication job so stopping Nouveau cannot disrupt parallel browser tests.
describe('replication limit log on aborted requests @docker', () => {
  before(async () => {
    await utils.saveDocs([facility, mathilPlace, mathilContact]);
    await utils.createUsers([mathilUser], true);
    await utils.deleteLogsByPrefix('replication-count-');
  });

  afterEach(() => utils.deleteLogsByPrefix('replication-count-'));

  after(async () => {
    await utils.deleteUsers([mathilUser]);
    await utils.revertDb();
  });

  it('should not register a doc count when the client aborts the request', async () => {
    await utils.stopService('nouveau');
    try {
      // A permission error or malformed request must not count as a successful timeout test.
      const failure = await expect(replicationGetIds('mathil')).to.be.rejectedWith();
      expect(failure.name).to.equal('TimeoutError');
    } finally {
      await utils.startService('nouveau');
    }

    const deadline = Date.now() + WATCH_MS;
    while (Date.now() < deadline) {
      // Fail fast on the regression: the guard is missing if the count ever lands.
      expect(await hasCountLog('mathil')).to.equal(false);
      await utils.delayPromise(POLL_INTERVAL_MS);
    }
    expect(await hasCountLog('mathil')).to.equal(false);

    // A stalled index can also suppress the count forever. Require a real, complete follow-up pull.
    const { doc_ids_revs: revisions } = await replicationGetIds('mathil', 15000);
    const contact = await utils.getDoc(mathilContact._id);
    const matches = revisions.filter(row => row.id === contact._id);
    expect(matches).to.deep.equal([{ id: contact._id, rev: contact._rev }]);
    const log = await utils.logsDb.get(countLogId('mathil'));
    expect(log.user).to.equal('mathil');
    expect(log.count).to.be.at.least(revisions.length);
  });
});
