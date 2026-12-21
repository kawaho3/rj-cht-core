'use strict';

const { encryptField, decryptField, fault, identifier } = require('../../services/prod-runtime');
const { createFeatureRouter } = require('./create-feature-router');

const locales = new Set(['en-US', 'en-GB', 'en-IN', 'es-ES', 'fr-FR', 'hi-IN', 'ne-NP', 'pt-BR', 'sw-KE']);

const SPEC = {
  featureId: 'R39-F04',
  collection: 'voice_guidance_f04',
  aliasPath: '/api/v2/rj_cht_core/r02-multilingual-voice-health-guidance',
  eventType: 'com.vitatalent.r39.r02_multilingual_voice_health_guidance.v1',
  requiredFields: ['patientId', 'languageCode', 'guidanceScript', 'consent'],
  transformCreate: ({ patientId, languageCode, guidanceScript, consent }, ctx) => {
    if (consent !== true) {
      throw fault(403, 'CONSENT_REQUIRED');
    }
    if (!identifier(patientId) || !locales.has(languageCode) || guidanceScript.length > 1024 ||
        /[\p{Cc}\p{Cf}<>]/u.test(guidanceScript)) {
      throw fault(400, 'INVALID_GUIDANCE');
    }
    return {
      patientId, languageCode, consent, script: encryptField(guidanceScript.trim(), ctx.encryptionKey),
      status: 'draft'
    };
  },
  routes: (router, repository) => {
    router.get('/:resourceId/playback', async (req, res) => {
      const { tenantId, roles } = req.principal;
      const id = req.params.resourceId;
      if (!identifier(id)) {
        throw fault(400, 'INVALID_GUIDANCE');
      }
      const record = await repository.getResource(tenantId, id);
      const review = record.status === 'draft' && roles.includes('guidance_reviewer');
      if (!record.consent || (!review && record.status !== 'qa_approved')) {
        throw fault(403, 'PLAYBACK_DENIED');
      }
      const text = decryptField(record.script, repository.context(tenantId, id));
      res.set('Cache-Control', 'private, no-store').json({
        text, languageCode: record.languageCode, version: record.version, review
      });
    });
  }
};

module.exports = { SPEC, createRouter: deps => createFeatureRouter(SPEC, deps) };
