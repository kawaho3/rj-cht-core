const { assert } = require('chai');
const { rejects } = require('node:assert/strict');
const sinon = require('sinon');
const request = require('@medic/couch-request');
const secureSettings = require('@medic/settings');
const logger = require('@medic/logger');

const outbound = require('../src/outbound');
const whatsappCloud = require('../src/whatsapp-cloud');

describe('whatsapp-cloud outbound adapter', () => {
  afterEach(() => {
    sinon.restore();
  });

  describe('normalizePhoneNumber', () => {
    it('normalizes E.164 numbers with symbols and whitespace', () => {
      assert.equal(whatsappCloud.normalizePhoneNumber('+91 (987) 654-3210'), '919876543210');
      assert.equal(whatsappCloud.normalizePhoneNumber(' +1 415.555.0199 '), '14155550199');
      assert.equal(whatsappCloud.normalizePhoneNumber(14155550199), '14155550199');
    });

    it('throws when phone number is missing or invalid', () => {
      assert.throws(() => whatsappCloud.normalizePhoneNumber(''), /required/);
      assert.throws(() => whatsappCloud.normalizePhoneNumber(null), /required/);
      assert.throws(() => whatsappCloud.normalizePhoneNumber(undefined), /required/);
      assert.throws(() => whatsappCloud.normalizePhoneNumber('123'), /Invalid WhatsApp recipient phone number/);
      assert.throws(() => whatsappCloud.normalizePhoneNumber('abc1234567'), /Invalid WhatsApp recipient phone number/);
      assert.throws(() => whatsappCloud.normalizePhoneNumber('09876543210'), /international country code/);
      assert.throws(() => whatsappCloud.normalizePhoneNumber('91+876543210'), /Invalid WhatsApp recipient/);
      assert.throws(() => whatsappCloud.normalizePhoneNumber(-919876543210), /Invalid WhatsApp recipient/);
      assert.throws(() => whatsappCloud.normalizePhoneNumber('-919876543210'), /Invalid WhatsApp recipient/);
      assert.throws(() => whatsappCloud.normalizePhoneNumber('1234567890123456'), /Invalid WhatsApp recipient/);
    });
  });

  describe('buildWhatsAppUrl', () => {
    it('builds default Meta Graph API messages URL', () => {
      const url = whatsappCloud.buildWhatsAppUrl({
        adapter: 'whatsapp-cloud',
        phone_number_id: '10492837465',
      });
      assert.equal(url, 'https://graph.facebook.com/v21.0/10492837465/messages');
    });

    it('supports custom base_url and api_version', () => {
      const previous = process.env.WHATSAPP_CLOUD_TRUSTED_BASE_URL;
      process.env.WHATSAPP_CLOUD_TRUSTED_BASE_URL = 'https://proxy.example.com/graph';
      try {
        assert.throws(() => whatsappCloud.buildWhatsAppUrl({
          base_url: 'https://proxy.example.com/elsewhere', phone_number_id: '123',
        }), /not approved/);
        const url = whatsappCloud.buildWhatsAppUrl({
          adapter: 'whatsapp-cloud',
          base_url: 'https://proxy.example.com/graph',
          api_version: 'v22.0',
          phone_number_id: '99887766',
        });
        assert.equal(url, 'https://proxy.example.com/graph/v22.0/99887766/messages');
      } finally {
        if (previous === undefined) {
          delete process.env.WHATSAPP_CLOUD_TRUSTED_BASE_URL;
        } else {
          process.env.WHATSAPP_CLOUD_TRUSTED_BASE_URL = previous;
        }
      }
    });

    it('throws when phone_number_id is missing', () => {
      assert.throws(
        () => whatsappCloud.buildWhatsAppUrl({ adapter: 'whatsapp-cloud' }),
        /phone_number_id must be a string of digits/
      );
    });

    it('rejects path fragments in identifiers and bases that could expose credentials', () => {
      assert.throws(() => whatsappCloud.buildWhatsAppUrl({ phone_number_id: '123/../456' }), /phone_number_id/);
      const invalidVersion = { phone_number_id: '123', api_version: '../' };
      assert.throws(() => whatsappCloud.buildWhatsAppUrl(invalidVersion), /api_version/);
      for (const baseUrl of ['not-a-url', 'http://proxy.example.com', 'https://proxy.example.com/?token=example']) {
        const destination = { phone_number_id: '123', base_url: baseUrl };
        assert.throws(() => whatsappCloud.buildWhatsAppUrl(destination), /HTTPS URL/);
      }
    });
  });

  describe('buildWhatsAppPayload', () => {
    it('builds a template payload with header, body, and button parameters', () => {
      const payload = whatsappCloud.buildWhatsAppPayload(
        {
          to: '+91 98765-43210',
          clinic_name: 'Sunrise Clinic',
          patient_name: 'Asha',
          visit_date: '2026-12-15',
          booking_token: 'abc-123',
        },
        {
          adapter: 'whatsapp-cloud',
          phone_number_id: '10492837465',
          template: {
            name: 'appointment_recall',
            language: 'en',
            header_params: ['clinic_name'],
            body_params: ['patient_name', 'visit_date'],
            button_params: ['booking_token'],
          },
        }
      );

      assert.deepEqual(payload, {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: '919876543210',
        type: 'template',
        template: {
          name: 'appointment_recall',
          language: { code: 'en' },
          components: [
            {
              type: 'header',
              parameters: [{ type: 'text', text: 'Sunrise Clinic' }],
            },
            {
              type: 'body',
              parameters: [
                { type: 'text', text: 'Asha' },
                { type: 'text', text: '2026-12-15' },
              ],
            },
            {
              type: 'button',
              sub_type: 'url',
              index: '0',
              parameters: [{ type: 'text', text: 'abc-123' }],
            },
          ],
        },
      });
    });

    it('builds a minimal template payload using payload template_name and default language', () => {
      const payload = whatsappCloud.buildWhatsAppPayload(
        {
          to: '+254700123456',
          template_name: 'welcome_alert',
        },
        {
          adapter: 'whatsapp-cloud',
          phone_number_id: '10492837465',
        }
      );

      assert.deepEqual(payload, {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: '254700123456',
        type: 'template',
        template: {
          name: 'welcome_alert',
          language: { code: 'en_US' },
        },
      });
    });

    it('builds a text message payload with preview_url', () => {
      const payload = whatsappCloud.buildWhatsAppPayload(
        {
          to: '+1 415 555 0100',
          body: 'Your lab report is ready: https://clinic.example/r/42',
          preview_url: true,
        },
        {
          adapter: 'whatsapp-cloud',
          phone_number_id: '10492837465',
        }
      );

      assert.deepEqual(payload, {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: '14155550100',
        type: 'text',
        text: {
          preview_url: true,
          body: 'Your lab report is ready: https://clinic.example/r/42',
        },
      });
    });

    it('throws for missing template name, missing text body, or invalid message_type', () => {
      assert.throws(
        () => whatsappCloud.buildWhatsAppPayload(
          { to: '+919876543210' },
          { adapter: 'whatsapp-cloud', phone_number_id: '123', message_type: 'template' }
        ),
        /template\.name/
      );
      assert.throws(
        () => whatsappCloud.buildWhatsAppPayload(
          { to: '+919876543210', body: '   ' },
          { adapter: 'whatsapp-cloud', phone_number_id: '123', message_type: 'text' }
        ),
        /payload\.body or payload\.text/
      );
      assert.throws(
        () => whatsappCloud.buildWhatsAppPayload(
          { to: '+919876543210' },
          { adapter: 'whatsapp-cloud', phone_number_id: '123', message_type: 'sticker' }
        ),
        /Unsupported WhatsApp message_type/
      );
    });

    it('keeps mapped parameter strings literal and rejects non-text parameter values', () => {
      const config = { template: { name: 'confirmation' } };
      const payload = { to: '+919876543210', body_params: ['status'], status: 'confirmed' };
      assert.deepEqual(whatsappCloud.buildWhatsAppPayload(payload, config).template.components, [
        { type: 'body', parameters: [{ type: 'text', text: 'status' }] },
      ]);
      assert.throws(
        () => whatsappCloud.buildWhatsAppPayload({ ...payload, body_params: [{ summary: 'example' }] }, config),
        /body_params requires text values/
      );
      assert.throws(
        () => whatsappCloud.buildWhatsAppPayload({ ...payload, body_params: 'status' }, config),
        /body_params must be an array/
      );
    });

    it('validates template options and text preview configuration', () => {
      const to = '+919876543210';
      const template = { name: 'confirmation' };
      assert.throws(() => whatsappCloud.buildWhatsAppPayload({ to }, { template: { ...template, language: 42 } }),
        /language must be a language code/);
      assert.throws(
        () => whatsappCloud.buildWhatsAppPayload(
          { to, button_params: ['value'] }, { template: { ...template, button_sub_type: 'quick_reply' } }
        ),
        /support URL buttons/
      );
      assert.throws(() => whatsappCloud.buildWhatsAppPayload({ to, text: 'example', preview_url: 'false' }, {}),
        /preview_url must be a boolean/);
      assert.throws(() => whatsappCloud.buildWhatsAppPayload({ to, text: 'x'.repeat(4097) }, {}), /4096 characters/);
    });
  });

  describe('outbound.send integration with whatsapp-cloud and bearer auth', () => {
    it('maps a record, sends a WhatsApp template via bearer auth, and deduplicates', async () => {
      const postStub = sinon.stub(request, 'post').resolves({
        ok: true,
        body: { messages: [{ id: 'wamid.example' }] },
      });
      const credsStub = sinon.stub(secureSettings, 'getCredentials').resolves('meta-secret-token');

      const config = {
        destination: {
          adapter: 'whatsapp-cloud',
          phone_number_id: '10492837465',
          api_version: 'v21.0',
          template: {
            name: 'followup_reminder',
            language: 'en_US',
            body_params: ['patient_name', 'due_date'],
          },
          auth: {
            type: 'bearer',
            token_key: 'whatsapp.cloud.token',
          },
        },
        mapping: {
          to: 'doc.contact.phone',
          patient_name: 'doc.contact.name',
          due_date: 'doc.fields.next_visit_date',
        },
      };

      const record = {
        _id: 'report-123',
        contact: { name: 'Ravi', phone: '+91 98765 43210' },
        fields: { next_visit_date: '2026-12-20' },
      };
      const recordInfo = {};

      const firstResult = await outbound.send(config, 'whatsapp_recall', record, recordInfo);
      assert.equal(firstResult, true);
      assert.equal(credsStub.callCount, 1);
      assert.equal(credsStub.args[0][0], 'whatsapp.cloud.token');
      assert.equal(postStub.callCount, 1);
      assert.deepEqual(postStub.args[0][0], {
        url: 'https://graph.facebook.com/v21.0/10492837465/messages',
        timeout: 10000,
        simple: false,
        redirect: 'error',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer meta-secret-token',
        },
        body: {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: '919876543210',
          type: 'template',
          template: {
            name: 'followup_reminder',
            language: { code: 'en_US' },
            components: [
              {
                type: 'body',
                parameters: [
                  { type: 'text', text: 'Ravi' },
                  { type: 'text', text: '2026-12-20' },
                ],
              },
            ],
          },
        },
      });
      assert.equal(recordInfo.completed_tasks.length, 1);
      assert.equal(recordInfo.completed_tasks[0].name, 'whatsapp_recall');

      record.contact.phone = '+91 (98765) 43210';
      const secondResult = await outbound.send(config, 'whatsapp_recall', record, recordInfo);
      assert.equal(secondResult, false);
      assert.equal(postStub.callCount, 1);
    });

    it('rejects bearer auth when neither token_key nor value_key is configured', async () => {
      const config = {
        destination: {
          adapter: 'whatsapp-cloud',
          phone_number_id: '10492837465',
          auth: { type: 'bearer' },
        },
        mapping: {
          to: 'doc.phone',
          body: 'doc.message',
        },
      };

      let caught;
      try {
        await outbound.send(config, 'wa_text', { _id: 'r1', phone: '+919876543210', message: 'Hello' }, {});
      } catch (err) {
        caught = err;
      }

      assert.ok(caught);
      assert.match(caught.message, /requires token_key or value_key/);
    });

    it('wraps WhatsApp payload validation errors as OutboundError', async () => {
      const config = {
        destination: {
          adapter: 'whatsapp-cloud',
          phone_number_id: '10492837465',
        },
        mapping: {
          to: 'doc.phone',
          body: 'doc.message',
        },
      };

      let caught;
      try {
        await outbound.send(config, 'wa_bad_phone', { _id: 'r2', phone: 'not-a-phone', message: 'Hello' }, {});
      } catch (err) {
        caught = err;
      }

      assert.ok(caught);
      assert.equal(caught.constructor.name, 'OutboundError');
      assert.match(caught.message, /Invalid WhatsApp recipient phone number/);
    });

    it('sends JSON, keeps messages out of logs, and records completion only after Meta accepts', async () => {
      const config = {
        destination: {
          adapter: 'whatsapp-cloud',
          phone_number_id: '123456',
          auth: { type: 'bearer', value_key: 'whatsapp.cloud.token' },
          headers: { 'User-Agent': { value: 'CHT outbound test' } },
        },
        mapping: { to: 'doc.phone', body: 'doc.message' },
      };
      const record = { _id: 'report-1', phone: '+919876543210', message: 'Private message fixture' };
      const info = {};
      const fetch = sinon.stub(global, 'fetch');
      fetch.onFirstCall().rejects(new Error('Private message fixture and example-token'));
      fetch.onSecondCall().resolves(Response.json({ error: { message: 'example-token' } }, { status: 429 }));
      fetch.onThirdCall().resolves(Response.json({}));
      fetch.onCall(3).resolves(Response.json({ messages: [{ id: 'wamid.example' }] }));
      sinon.stub(secureSettings, 'getCredentials').resolves('example-token');
      const debug = sinon.stub(logger, 'debug');
      const error = sinon.stub(logger, 'error');

      await rejects(outbound.send(config, 'wa_text', record, info), /WhatsApp Cloud request failed/);
      await rejects(outbound.send(config, 'wa_text', record, info), /WhatsApp Cloud returned HTTP 429/);
      await rejects(outbound.send(config, 'wa_text', record, info), /response did not contain a message ID/);
      assert.notProperty(info, 'completed_tasks');

      assert.isTrue(await outbound.send(config, 'wa_text', record, info));
      assert.lengthOf(info.completed_tasks, 1);
      const [url, options] = fetch.firstCall.args;
      assert.equal(url, 'https://graph.facebook.com/v21.0/123456/messages');
      assert.equal(options.method, 'POST');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.authorization, 'Bearer example-token');
      assert.deepEqual(JSON.parse(options.body).text, { body: record.message, preview_url: false });
      assert.notMatch(JSON.stringify([debug.args, error.args]), /Private message fixture|example-token|919876543210/);
    });

    it('redacts mapping exceptions and rejects unapproved origins before loading a credential', async () => {
      const destination = {
        adapter: 'whatsapp-cloud', phone_number_id: '123', auth: { type: 'bearer', token_key: 'wa' }
      };
      const record = { _id: 'r1', phone: '+919876543210', message: 'PRIVATE_TEXT' };
      const mapping = { to: 'doc.phone', body: { expr: 'JSON.parse(doc.message)' } };
      const post = sinon.stub(request, 'post');
      const vault = sinon.stub(secureSettings, 'getCredentials');
      const error = sinon.stub(logger, 'error');
      await rejects(outbound.send({ destination, mapping }, 'wa', record, {}), {
        message: 'WhatsApp Cloud field mapping failed'
      });
      assert.notInclude(JSON.stringify(error.args), 'PRIVATE_TEXT');
      const config = {
        destination: { ...destination, base_url: 'https://unapproved.example' },
        mapping: { to: 'doc.phone', body: 'doc.message' }
      };
      await rejects(outbound.send(config, 'wa', record, {}), /not approved/);
      sinon.assert.notCalled(vault);
      sinon.assert.notCalled(post);
    });

    it('rejects WhatsApp sends without bearer auth before any network request', async () => {
      const post = sinon.stub(request, 'post');
      const config = {
        destination: { adapter: 'whatsapp-cloud', phone_number_id: '123456' },
        mapping: { to: 'doc.phone', body: 'doc.message' },
      };
      const record = { _id: 'r1', phone: '+919876543210', message: 'Example' };
      await rejects(outbound.send(config, 'wa_text', record, {}), /requires bearer authentication/);
      sinon.assert.notCalled(post);
    });

    it('reports absent or invalid bearer credentials and drops underlying credential errors', async () => {
      const config = {
        destination: { adapter: 'whatsapp-cloud', phone_number_id: '123', auth: { type: 'bearer', token_key: 'wa' } },
        mapping: { to: 'doc.phone', body: 'doc.message' },
      };
      const record = { _id: 'r1', phone: '+919876543210', message: 'Example' };
      const credentials = sinon.stub(secureSettings, 'getCredentials');
      credentials.onFirstCall().resolves(undefined);
      credentials.onSecondCall().rejects(new Error('private error'));
      credentials.onThirdCall().resolves('token with spaces');
      const post = sinon.stub(request, 'post');

      await rejects(outbound.send(config, 'wa_text', record, {}), /Credentials for 'wa' have not been configured/);
      await rejects(outbound.send(config, 'wa_text', record, {}), {
        message: 'Unable to load outbound bearer credentials',
      });
      await rejects(outbound.send(config, 'wa_text', record, {}), /must contain a valid token/);
      config.destination.phone_number_id = 'not-a-phone-id';
      await rejects(outbound.send(config, 'wa_text', record, {}), /phone_number_id must be a string of digits/);
      sinon.assert.notCalled(post);
    });
  });
});
