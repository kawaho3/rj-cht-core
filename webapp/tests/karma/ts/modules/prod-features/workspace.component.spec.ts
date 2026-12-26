import { expect } from 'chai';
import sinon from 'sinon';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { RouterTestingModule } from '@angular/router/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { TranslateModule } from '@ngx-translate/core';
import { BehaviorSubject } from 'rxjs';
import { DbService } from '@mm-services/db.service';
import { SessionService } from '@mm-services/session.service';
import { WorkspaceComponent } from '@mm-modules/prod-features/workspace.component';
import { PROD_FEATURE_ROUTES } from '@mm-modules/prod-features/prod-feature-registry';

describe('Feature directory and session workspace', () => {
  let fixture: ComponentFixture<WorkspaceComponent>;
  let http: HttpTestingController;
  let db;
  let params;
  const api = '/api/v2/prod/';
  const feature = { featureId: 'R39-F04', slug: 'voice-guidance', fields: { title: 'string' },
    required: ['title'], transitions: [{ from: 'draft', to: 'approved' }], canCreate: true, canDelete: true };
  const item = { resourceId: 'visit', version: 3, status: 'draft' };
  const tick = async () => {
    await fixture.componentInstance.loaded;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const enter = async (items = [item]) => {
    http.expectOne(api + 'catalog').flush({ features: [feature] });
    await Promise.resolve();
    http.expectOne(req => req.url === api + feature.slug).flush({ items, nextCursor: null });
    await tick();
  };

  beforeEach(async () => {
    params = new BehaviorSubject(convertToParamMap({ featureId: 'r39-f04' }));
    db = { get: sinon.stub().rejects({ status: 404 }), put: sinon.stub().resolves() };
    await TestBed.configureTestingModule({
      imports: [WorkspaceComponent, HttpClientTestingModule, RouterTestingModule, TranslateModule.forRoot()],
      providers: [
        { provide: ActivatedRoute, useValue: { paramMap: params } },
        { provide: DbService, useValue: { get: () => db } },
        { provide: SessionService, useValue: { isOnlineOnly: () => false } },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(WorkspaceComponent);
    fixture.detectChanges();
  });

  afterEach(() => {
    http.verify();
    fixture.destroy();
    sinon.restore();
  });

  it('mounts a real route, validates input and saves only directory names offline', async () => {
    expect(PROD_FEATURE_ROUTES.map(r => r.path)).to.deep.equal(['prod/features', 'prod/features/:featureId']);
    await enter();
    const el = fixture.nativeElement;
    expect(el.textContent).to.include('visit');
    expect(el.querySelector('button[type=submit]').disabled).to.equal(true);
    expect(el.querySelector('textarea,input[type=password]')).to.equal(null);
    expect(db.put.firstCall.args[0].names).to.deep.equal([feature.slug]);
    expect(JSON.stringify(db.put.firstCall.args[0])).not.to.include('visit');
    const input = el.querySelector('input');
    input.value = 'synthetic';
    input.dispatchEvent(new Event('input'));
    await tick();
    el.querySelector('button[type=submit]').click();
    const request = http.expectOne(api + feature.slug);
    expect(request.request.method).to.equal('POST');
    expect(request.request.body).to.deep.equal({ title: 'synthetic' });
    expect(request.request.headers.get('X-CHT-Request')).to.equal('1');
    const key = request.request.headers.get('Idempotency-Key');
    expect(key).to.have.length(36);
    request.flush({}, { status: 503, statusText: 'Unavailable' });
    await tick();
    expect(el.querySelector('[role=alert]')).to.exist;
    el.querySelector('[role=alert] button').click();
    const retry = http.expectOne(api + feature.slug);
    expect(retry.request.headers.get('Idempotency-Key')).to.equal(key);
    retry.flush({});
    await Promise.resolve();
    await enter();
  });

  it('binds a transition to the displayed version and clears stale results on conflict', async () => {
    await enter();
    fixture.nativeElement.querySelector('article button').click();
    const update = http.expectOne(api + feature.slug + '/visit');
    expect(update.request.method).to.equal('PUT');
    expect(update.request.body).to.deep.equal({ status: 'approved', expectedVersion: 3 });
    update.flush({}, { status: 409, statusText: 'Conflict' });
    await tick();
    expect(fixture.nativeElement.textContent).to.include('prod.conflict');
    expect(fixture.nativeElement.textContent).not.to.include('visit');
    expect(fixture.componentInstance.canRetry).to.equal(false);
  });

  it('confirms delete, sends the saved version and refreshes to an empty list', async () => {
    await enter();
    const el = fixture.nativeElement;
    el.querySelectorAll('article button')[1].click();
    await tick();
    expect(el.textContent).to.include('prod.confirm');
    el.querySelectorAll('article button')[1].click();
    const request = http.expectOne(api + feature.slug + '/visit');
    expect(request.request.method).to.equal('DELETE');
    expect(request.request.body).to.deep.equal({ expectedVersion: 3 });
    request.flush({});
    await Promise.resolve();
    await enter([]);
    expect(el.textContent).to.include('prod.none');
  });

  it('does not issue a record query for an unauthorized deep link', async () => {
    http.expectOne(api + 'catalog').flush({ features: [] });
    await tick();
    expect(fixture.componentInstance.error).to.equal('prod.error');
    expect(fixture.nativeElement.querySelector('form')).to.equal(null);
  });

  it('shows cached names without data or write controls offline', async () => {
    db.get.resolves({ names: ['voice-guidance'] });
    http.expectOne(api + 'catalog').error(new ProgressEvent('offline'));
    await tick();
    expect(fixture.nativeElement.textContent).to.include('voice-guidance');
    expect(fixture.nativeElement.querySelector('form')).to.equal(null);
    expect(fixture.componentInstance.error).to.equal('prod.offline');
  });

  it('ignores a late response after navigating to another view', async () => {
    const old = http.expectOne(api + 'catalog');
    params.next(convertToParamMap({}));
    http.expectOne(api + 'catalog').flush({ features: [] });
    old.flush({ features: [feature] });
    await tick();
    expect(fixture.nativeElement.textContent).to.include('prod.empty');
    expect(fixture.componentInstance.features).to.deep.equal([]);
  });

  it('checks a native receipt before writing and keeps the proof out of the offline directory', async () => {
    const slug = 'offline-field-sync';
    const fields = { receiptId: 'string', receiptProof: 'string' };
    http.expectOne(api + 'catalog').flush({ features: [{ ...feature, slug, fields, required: Object.keys(fields) }] });
    await Promise.resolve();
    http.expectOne(req => req.url === api + slug).flush({ items: [], nextCursor: null });
    await tick();
    expect(fixture.nativeElement.querySelectorAll('input')).to.have.length(1);
    const component = fixture.componentInstance;
    const id = 'a'.repeat(64);
    component.draft.receiptId = id;
    const save = component.write();
    const read = http.expectOne('/api/v2/rj_cht_core/offline-first-chw-field-sync-hardening/' + id);
    expect(read.request.headers.get('X-CHT-Receipt')).to.equal('1');
    const checksum = 'b'.repeat(64);
    read.flush({ id, audit_checksum: checksum }, { headers: { 'X-CHT-Receipt': 'signed' } });
    await Promise.resolve();
    await Promise.resolve();
    const post = http.expectOne(api + slug);
    expect(post.request.body).to.deep.equal({ receiptId: id, receiptProof: 'signed', resourceId: checksum });
    post.flush({}, { status: 409, statusText: 'Conflict' });
    await save;
    expect(component.error).to.equal('prod.conflict');
    expect(JSON.stringify(db.put.firstCall.args[0])).not.to.include('signed');
  });

  it('rejects a caller-supplied receipt path before contacting a native controller', async () => {
    await enter();
    const component = fixture.componentInstance;
    component.feature = { ...feature, slug: 'dedicated-phi-zone' };
    component.draft.receiptId = '../another-user';
    await component.write();
    expect(component.error).to.equal('prod.error');
    expect(component.canRetry).to.equal(false);
  });
});
