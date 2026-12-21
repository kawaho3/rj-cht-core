'use strict';

const { createFeatureRouter } = require('./create-feature-router');

const CORE_WEB_ROUTES = ['/patients', '/tasks', '/forms/:id', '/messages', '/telehealth', '/supervisor'];

const SPEC = {
  featureId: 'R39-F38',
  collection: 'web_workspace_sessions_f38',
  eventType: 'com.vitatalent.r39.standalone_web_application.v1',
  requiredFields: ['userId', 'prefs'],
  transformCreate: (body) => {
    if (!body.prefs || typeof body.prefs !== 'object' || Array.isArray(body.prefs)) {
      const err = new Error('Workspace prefs must be a JSON object');
      err.status = 400;
      err.code = 'INVALID_PREFS';
      throw err;
    }
    return {
      userId: String(body.userId).trim(),
      enabledRoutes: CORE_WEB_ROUTES,
      commandPaletteShortcut: 'Cmd/Ctrl+K',
      wcagAaVerified: body.wcagAaVerified !== false,
      standaloneMode: true,
      prefs: body.prefs,
      status: 'bootstrapped'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'active').trim()
  })
};

module.exports = {
  SPEC,
  CORE_WEB_ROUTES,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
