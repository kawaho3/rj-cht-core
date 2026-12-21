const { captureTranslation, restoreAll } = require('@utils/language-recovery');
const languagesPage = require('@page-objects/default/translations/languages.wdio.page');
const commonPage = require('@page-objects/default/common/common.wdio.page');
const utils = require('@utils');
const userSettingsElements = require('@page-objects/default/users/user-settings.wdio.page');
const contactsPage = require('@page-objects/default/contacts/contacts.wdio.page');
const reportsPage = require('@page-objects/default/reports/reports.wdio.page');
const loginPage = require('@page-objects/default/login/login.wdio.page');
const messagesPage = require('@page-objects/default/sms/messages.wdio.page');


const addTranslations = async (langCode, translations = {}) => {
  const waitForServiceWorker = await utils.waitForApiLogs(utils.SW_SUCCESSFUL_REGEX);
  try {
    await Promise.all([utils.addTranslations(langCode, translations), waitForServiceWorker.promise]);
    await commonPage.closeReloadModal(true);
  } finally {
    waitForServiceWorker.cancel();
  }
};

describe('Adding new language', () => {
  const NEW_LANG_NAME = 'Afrikaans';
  const NEW_LANG_CODE = 'afr';
  let original;
  let profile;
  let restore;
  const NEW_TRANSLATIONS = {
    'No messages found': 'Geen boodskappe gevind nie',
    'No contacts found': 'Geen mense gevind nie',
    'reports.none': 'Geen verslae gevind nie',
    'Analytics': 'Analytiks'
  };

  before(async () => {
    await loginPage.cookieLogin();
    [original, profile, restore] = await Promise.all([
      utils.getSettings(), utils.getUserDoc(), captureTranslation(utils.db, 'messages-' + NEW_LANG_CODE),
    ]);
    await utils.enableLanguages([NEW_LANG_CODE]);
  });

  after(async () => {
    if (!original) {
      return;
    }
    // These documents survive the generic database cleanup. Restore them even after a failed UI step.
    await restoreAll([
      restore,
      () => utils.revertSettings(true),
      async () => {
        const current = await utils.getUserDoc();
        if (current.language !== profile.language) {
          await utils.saveDoc({ ...current, language: profile.language });
        }
      }
    ]);
    const [settings, restored] = await Promise.all([utils.getSettings(), utils.getUserDoc()]);
    expect(settings.locale).to.equal(original.locale);
    expect(settings.locale_outgoing).to.equal(original.locale_outgoing);
    expect(settings.languages).to.deep.equal(original.languages);
    expect(restored.language).to.equal(profile.language);
  });

  describe('admin app', () => {
    it('should show in enabled language list', async () => {
      await languagesPage.goToLanguagesTab();
      await languagesPage.addNewLanguage(NEW_LANG_CODE, NEW_LANG_NAME);
      const languageName = await languagesPage.languageDisplayed(NEW_LANG_CODE);
      expect(languageName.trim()).to.equal(NEW_LANG_NAME);
    });

    it('should be set as Default language ', async () => {
      expect(await languagesPage.selectLanguage(languagesPage.defaultLanguageDropdown, NEW_LANG_CODE)).to.be.true;
      const firstSave = await utils.getSettings();
      expect(firstSave.locale).to.equal(NEW_LANG_CODE);
      expect(firstSave.locale_outgoing).to.equal(original.locale_outgoing);
      expect(await languagesPage.selectLanguage(languagesPage.outgoingLanguageDropdown, NEW_LANG_CODE)).to.be.true;
      const secondSave = await utils.getSettings();
      expect(secondSave.locale).to.equal(NEW_LANG_CODE);
      expect(secondSave.locale_outgoing).to.equal(NEW_LANG_CODE);
    });
  });

  describe('webapp', () => {
    it('should add new translations', async () => {
      await commonPage.goToBase();
      await addTranslations(NEW_LANG_CODE, NEW_TRANSLATIONS);
      await userSettingsElements.setLanguage(NEW_LANG_CODE);
      await browser.waitUntil(
        async () => await commonPage.tabsSelector.analyticsTab().getText() === NEW_TRANSLATIONS.Analytics
      );

      // Check for translations in the UI
      await commonPage.goToMessages();
      await commonPage.waitForPageLoaded();
      expect(await messagesPage.getMessageLoadingStatus()).to.equal(NEW_TRANSLATIONS['No messages found']);

      await commonPage.goToReports();
      await commonPage.waitForPageLoaded();
      expect(await reportsPage.getReportListLoadingStatus()).to.equal(NEW_TRANSLATIONS['reports.none']);

      await commonPage.goToPeople();
      await commonPage.waitForPageLoaded();
      expect(await contactsPage.getContactListLoadingStatus()).to.equal(NEW_TRANSLATIONS['No contacts found']);
    });

    it('should support deleting translations', async () => {
      await utils.deleteDoc(`messages-${NEW_LANG_CODE}`);

      await utils.stopApi();
      await utils.startApi();
      await commonPage.goToReports();
    }).timeout(120 * 1000);
  });
});
