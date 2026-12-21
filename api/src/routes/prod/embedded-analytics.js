'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const CRON_PATTERN = /^[\d*/,-]+\s+[\d*/,-]+\s+[\d*/,-]+\s+[\d*/,-]+\s+[\d*/,-]+$/;

const SPEC = {
  featureId: 'R39-F23',
  collection: 'report_schedules_f23',
  eventType: 'com.vitatalent.r39.r37_embedded_analytics_executive_dashboards.v1',
  requiredFields: ['dashboardId', 'cronExpr', 'embedTokenTtlSec'],
  transformCreate: (body, ctx) => {
    const cronExpr = String(body.cronExpr).trim();
    if (!CRON_PATTERN.test(cronExpr)) {
      const err = new Error(`Invalid 5-field cron expression: ${cronExpr}`);
      err.status = 400;
      err.code = 'INVALID_CRON_EXPR';
      throw err;
    }
    const embedTokenTtlSec = Number(body.embedTokenTtlSec);
    if (!Number.isInteger(embedTokenTtlSec) || embedTokenTtlSec < 60 || embedTokenTtlSec > 900) {
      const err = new Error('embedTokenTtlSec must be an integer between 60 and 900 seconds');
      err.status = 400;
      err.code = 'INVALID_EMBED_TTL';
      throw err;
    }
    const dashboardId = String(body.dashboardId).trim();
    const tokenPayload = JSON.stringify({
      tenantId: ctx.tenantId,
      actorId: ctx.actorId,
      dashboardId,
      exp: Math.floor(Date.now() / 1000) + embedTokenTtlSec
    });
    const embedTokenHmacSha256 = crypto
      .createHmac('sha256', ctx.encryptionKey || 'fallback-disabled')
      .update(tokenPayload)
      .digest('hex');
    return {
      dashboardId,
      cronExpr,
      embedTokenTtlSec,
      embedTokenHmacSha256,
      status: 'scheduled'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'paused').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
