describe('WebhooksCtrl', () => {
  'use strict';

  const { expect } = chai;
  const url = '/api/v1/webhooks';
  const definition = {
    name: 'visits',
    form: 'visit',
    url: 'https://receiver.example/visits',
    mapping: { id: 'doc._id', result: 'doc.fields.result' }
  };
  let scope;
  let http;
  let start;
  let page;

  beforeEach(module('adminApp'));

  beforeEach(inject(($controller, $rootScope, $httpBackend, $templateCache, $compile) => {
    http = $httpBackend;
    scope = $rootScope.$new();
    start = (admin = true) => {
      $controller('WebhooksCtrl', { $scope: scope, Session: { isAdmin: () => admin } });
      page = $compile($templateCache.get('templates/webhooks.html'))(scope);
      scope.$digest();
    };
  }));

  afterEach(() => {
    http.verifyNoOutstandingExpectation();
    http.verifyNoOutstandingRequest();
    scope.$destroy();
  });

  it('does not request configuration or offer creation to non-admins', () => {
    start(false);
    expect(scope.error).to.equal('admin.webhooks.forbidden');
    expect(page.find('form')).to.have.length(0);
  });

  it('submits explicit mappings and refreshes delivered and retry totals', () => {
    http.expectGET(url).respond({ enabled: false, destinations: [] });
    start();
    http.flush();

    scope.draft = {
      ...definition,
      fields: [{ source: 'doc._id', target: 'id' }, { source: 'doc.fields.result', target: 'result' }]
    };
    scope.$digest();
    const button = page.find('button[type=submit]');
    expect(button.prop('disabled')).to.equal(true);
    scope.draft.enableOutbound = true;
    scope.$digest();
    expect(button.prop('disabled')).to.equal(false);

    http.expectPOST(url, { ...definition, enableOutbound: true }).respond(201, { ok: true });
    http.expectGET(url).respond({
      enabled: true,
      destinations: [{ ...definition, delivered: 12, queued: 3, lastDelivery: 1735689600000 }]
    });
    page.find('form').triggerHandler('submit');
    http.flush();

    expect(page.find('summary').text()).to.contain('visits');
    expect(page.find('tbody td').eq(1).text()).to.equal('12');
    expect(page.find('tbody td').eq(2).text()).to.equal('3');
    expect(page.find('tbody td').eq(3).text()).not.to.equal('—');
    expect(scope.draft.fields).to.deep.equal([{}]);
  });

  it('rejects duplicate targets and clears stale status on a failed reload', () => {
    http.expectGET(url).respond({ enabled: true, destinations: [] });
    start();
    http.flush();
    scope.draft.fields = [{ source: 'doc._id', target: 'id' }, { source: 'doc.form', target: 'id' }];
    scope.create();
    expect(scope.error).to.equal('admin.webhooks.invalid');
    http.expectGET(url).respond(503);
    scope.reload();
    http.flush();
    expect(scope.status).to.equal(null);
    expect(scope.error).to.equal('Error retrieving settings');
  });
});
