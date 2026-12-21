/* global window, document */
const fs = require('node:fs');
const mockConfig = require('../mock-config');

const note = () => $('input[name="/data/note"]');
const amount = () => $('input[name="/data/amount"]');
const voiceEnabled = fs.existsSync('webapp/web-components/cht-form/src/voice-entry.directive.ts');

describe('Built form answers', () => {
  before(async () => {
    // Install before the custom element initializes. Never open a microphone in CI.
    await browser.addInitScript(() => {
      window.SpeechRecognition = class {
        start() {
          window.recognizer = this;
        }

        abort() {
          window.recognizer = null;
        }
      };
    });
  });

  beforeEach(async () => {
    await browser.url('/');
    await mockConfig.loadForm('default', 'test', 'answer_roundtrip');
    await note().waitForDisplayed();
  });

  it('submits manually typed answers without starting dictation', async () => {
    await note().setValue('Typed answer');
    await amount().setValue('3.5');
    expect(await $('.voice-entry').isExisting()).to.be.false;
    expect(await browser.execute(() => Boolean(window.recognizer))).to.be.false;
    const [doc] = await mockConfig.submitForm();
    expect(doc.fields).to.include({ note: 'Typed answer', amount: '3.5' });
  });

  // Voice entry rolls out separately. Once present, lack of a working control must fail the suite.
  if (voiceEnabled) {
    for (const [language, question, transcript, expected] of [
      ['en-IN', 'note', 'Blue\nGreen', 'Blue Green'],
      ['hi-IN', 'note', 'कल सुबह', 'कल सुबह'],
      ['hi-IN', 'amount', '००३.५००', '3.5'],
    ]) {
      it(`saves the confirmed ${language} ${question} exactly as previewed`, async () => {
        const field = question === 'note' ? note() : amount();
        await field.setValue('7');
        await browser.execute(lang => {
          document.getElementById('myform').voiceLanguage = lang;
        }, language);
        await $('.voice-entry .dictate').click();
        const actualLanguage = await browser.execute(text => {
          const session = window.recognizer;
          session.onresult({ results: [{ isFinal: true, 0: { transcript: text } }] });
          session.onend();
          return session.lang;
        }, transcript);
        expect(actualLanguage).to.equal(language);
        const preview = await $('.voice-entry output').getText();
        expect(preview).to.equal(expected);
        expect(await field.getValue()).to.equal('7');
        await $('.voice-entry .apply').click();
        const [doc] = await mockConfig.submitForm();
        expect(doc.fields[question]).to.equal(preview);
      });
    }
  }
});

describe('Lazy form runtime', () => {
  it('defines the custom element before loading form widgets and renders on demand', async () => {
    await browser.url('/');
    const loaded = () => browser.execute(() => typeof window.EnketoForm === 'function');
    await browser.execute(() => window.customElements.whenDefined('cht-form').then(() => true));
    expect(await loaded()).to.equal(false);
    await mockConfig.loadForm('default', 'test', 'answer_roundtrip');
    await note().waitForDisplayed();
    expect(await loaded()).to.equal(true);
  });
});
