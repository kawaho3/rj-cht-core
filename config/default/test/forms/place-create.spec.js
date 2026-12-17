const { expect } = require('chai');
const TestRunner = require('cht-conf-test-harness');

const harness = new TestRunner();

describe('Place creation form', () => {
  before(() => harness.start());
  after(() => harness.stop());
  beforeEach(() => harness.clear());
  afterEach(() => expect(harness.consoleErrors).to.be.empty);

  const placeTypes = [
    ['district_hospital', 'Health Facility'],
    ['health_center', 'Area'],
    ['clinic', 'Household'],
  ];

  for (const [type, label] of placeTypes) {
    it(`names the ${label} after the primary contact entered on the first page`, async () => {
      const name = 'Jane Doe';
      const { errors, contacts } = await harness.fillContactCreateForm(
        type,
        ['new_person', name, '', '1990-01-21', '', '', '', 'female', 'chw'],
        ['true']
      );

      expect(errors).to.be.empty;
      const place = contacts.find(doc => doc.type === type);
      const person = contacts.find(doc => doc.type === 'person');
      expect(person.name).to.equal(name);
      expect(place.contact._id).to.equal(person._id);
      expect(place.name).to.equal(`${name}'s ${label}`);
    });
  }

  it('keeps a manually entered name when the primary contact is skipped', async () => {
    const { errors, contacts } = await harness.fillContactCreateForm('health_center', ['none'], ['North Area']);

    expect(errors).to.be.empty;
    expect(contacts).to.have.lengthOf(1);
    expect(contacts[0].name).to.equal('North Area');
  });
});
