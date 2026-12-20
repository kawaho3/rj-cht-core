'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_FORMATS = new Set(['pdf_a', 'pdf', 'html']);
const UNSAFE_HTML = /<script\b|javascript:|onerror\s*=|onload\s*=/i;

const SPEC = {
  featureId: 'R39-F24',
  collection: 'document_exports_f24',
  eventType: 'com.vitatalent.r39.r01_deterministic_pdf_branded_report_export.v1',
  requiredFields: ['templateId', 'exportFormat', 'htmlPayload'],
  transformCreate: (body) => {
    const exportFormat = String(body.exportFormat).trim().toLowerCase();
    if (!ALLOWED_FORMATS.has(exportFormat)) {
      const err = new Error(`Unsupported exportFormat: ${exportFormat}`);
      err.status = 400;
      err.code = 'INVALID_EXPORT_FORMAT';
      throw err;
    }
    const htmlPayload = String(body.htmlPayload);
    if (UNSAFE_HTML.test(htmlPayload)) {
      const err = new Error('Unsafe script or event handler detected in PDF template payload');
      err.status = 400;
      err.code = 'UNSAFE_TEMPLATE_PAYLOAD';
      throw err;
    }
    const contentSha256 = crypto.createHash('sha256').update(htmlPayload).digest('hex');
    return {
      templateId: String(body.templateId).trim(),
      exportFormat,
      contentSha256,
      sanitizedHtmlBytes: Buffer.byteLength(htmlPayload, 'utf8'),
      status: 'queued'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'rendered').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
