// Keep each feature's executable specs with its implementation paths.
// Optional entries become mandatory as soon as any feature marker reaches the base or the candidate.
const features = {
  workspaces: {
    sources: ['api/src/controllers/workspaces.js', 'api/src/services/workspaces.js',
      'api/src/services/workspace-billing.js'],
    mocha: ['api/tests/mocha/controllers/workspaces.spec.js', 'api/tests/mocha/services/workspaces.spec.js',
      'api/tests/mocha/services/workspace-billing.spec.js'],
  },
  whatsapp: {
    sources: ['shared-libs/outbound/src/whatsapp-cloud.js'],
    mocha: ['shared-libs/outbound/test/whatsapp-cloud.spec.js'],
  },
  recall: {
    sources: ['shared-libs/transitions/src/lib/followup-recall.js'],
    mocha: ['shared-libs/transitions/test/unit/lib/followup-recall.spec.js'],
  },
  outpatient: {
    sources: ['config/outpatient-followup/app_settings/base_settings.json'],
    mocha: ['config/outpatient-followup/test/pack.spec.js'],
    instance: 'config/outpatient-followup/test/first-boot.sh',
  },
  pdf: {
    sources: ['webapp/src/ts/modules/reports/report-pdf.component.ts'],
    chrome: ['webapp/tests/karma/ts/modules/reports/report-pdf.component.spec.ts'],
  },
  studio: {
    sources: ['scripts/form-builder/builder.js', 'scripts/form-builder/install.js'],
    mocha: ['scripts/form-builder/test/builder.spec.js', 'scripts/form-builder/test/install.spec.js'],
    instance: 'scripts/form-builder/test/instance.sh',
  },
  dashboard: {
    sources: ['webapp/src/ts/modules/analytics/kpi-dashboard.component.ts'],
    chrome: ['webapp/tests/karma/ts/modules/analytics/kpi-dashboard.component.spec.ts'],
  },
  voice: {
    sources: ['webapp/web-components/cht-form/src/voice-entry.directive.ts'],
    chrome: ['webapp/web-components/cht-form/tests/karma/app.component.spec.ts'],
  },
  webhooks: {
    sources: ['shared-libs/outbound/src/webhook.js', 'api/src/controllers/webhooks.js',
      'admin/src/js/controllers/webhooks.js'],
    mocha: ['shared-libs/outbound/test/webhook.spec.js', 'api/tests/mocha/controllers/webhooks.spec.js'],
    chrome: ['admin/tests/unit/controllers/webhooks.spec.js'],
  },
  payments: {
    optional: true,
    sources: ['api/src/controllers/visit-payments.js', 'api/src/services/visit-payments.js',
      'sentinel/src/schedule/visit-payments.js', 'sentinel/src/lib/razorpay.js',
      'shared-libs/transitions/src/lib/visit-payments.js', 'shared-libs/transitions/src/transitions/visit_payment.js'],
    mocha: ['api/tests/mocha/controllers/visit-payments.spec.js', 'sentinel/tests/unit/schedule/visit-payments.spec.js',
      'shared-libs/transitions/test/unit/lib/visit-payments.spec.js',
      'shared-libs/transitions/test/unit/transitions/visit_payment.js'],
    instance: 'scripts/visit-payments/test.js',
  },
  sync: {
    optional: true,
    sources: ['api/src/controllers/field-sync.js', 'webapp/src/js/bootstrapper/field-sync.js',
      'core/offline-first/offline_first_chw_field_sync_hardening_service.js'],
    mocha: ['api/tests/mocha/controllers/field-sync.spec.js', 'webapp/tests/mocha/unit/field-sync.spec.js'],
    chrome: ['webapp/tests/karma/ts/services/replication.service.spec.ts',
      'webapp/tests/karma/ts/services/db-sync.service.spec.ts'],
    instance: 'scripts/ci/test-field-sync-instance.sh',
    fixtures: ['webapp/tests/mocha/unit/bootstrapper.spec.js', 'scripts/ci/verify-field-sync.js'],
  },
  archive: {
    optional: true,
    sources: ['api/src/controllers/dedicated-zone.js',
      'core/dedicated/dedicated_hipaa_phi_isolated_vpc_zone_service.js'],
    mocha: ['api/tests/mocha/controllers/dedicated-zone.spec.js'],
    instance: 'scripts/ci/test-archive-instance.sh',
    fixtures: ['scripts/phi/verify-instance.js', 'docker-compose.phi.yml'],
  },
  fhir: {
    sources: ['api/src/controllers/fhir-bridge.js', 'core/fhir/profile.js',
      'core/fhir/fhir_r4_dhis2_interoperability_bridge_schema.js',
      'core/fhir/fhir_r4_dhis2_interoperability_bridge_service.js',
      'core/fhir/fhir_r4_dhis2_interoperability_bridge_adapter.js',
      'scripts/fhir/bridge.js', 'scripts/fhir/codec.js'],
    mocha: ['api/tests/mocha/controllers/fhir-bridge.spec.js'],
    instance: 'scripts/ci/test-fhir-instance.sh',
    fixtures: ['scripts/ci/verify-fhir-bridge.js', 'docker-compose.fhir.yml', 'core/fhir/openapi.yml'],
  },
};

const specs = feature => [...feature.mocha || [], ...feature.chrome || []];

const select = (tracked, base = new Set()) => {
  const selected = {};
  for (const [name, feature] of Object.entries(features)) {
    const { sources, mocha = [], instance, fixtures = [], optional } = feature;
    // Shared browser suites and the archive harness exist before their optional provider.
    const markers = [...sources, ...mocha, ...fixtures, instance]
      .filter(path => path && !['webapp/tests/mocha/unit/bootstrapper.spec.js',
        'scripts/ci/test-archive-instance.sh'].includes(path));
    if (optional && !markers.some(path => tracked.has(path) || base.has(path))) {
      continue;
    }
    const required = [...sources, ...specs(feature), ...fixtures, instance].filter(Boolean);
    const missing = required.filter(path => !tracked.has(path));
    if (missing.length) {
      throw new Error(name + ' is missing required files: ' + missing.join(', '));
    }
    selected[name] = feature;
  }
  return selected;
};

const instances = selected => Object.keys(selected).filter(name => selected[name].instance);

module.exports = { features, specs, select, instances };
