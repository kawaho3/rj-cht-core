import { expect } from 'chai';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { RouterTestingModule } from '@angular/router/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { TranslateModule } from '@ngx-translate/core';
import { BehaviorSubject } from 'rxjs';
import { DbService } from '@mm-services/db.service';
import { SessionService } from '@mm-services/session.service';
import { WorkspaceComponent } from '@mm-modules/prod-features/workspace.component';

describe('Relationship management workspace', () => {
  let fixture: ComponentFixture<WorkspaceComponent>;
  let http: HttpTestingController;
  const api = '/api/v2/prod/';
  const feature = {
    featureId: 'R39-F09', slug: 'rebac-isolation', fields: {}, required: [],
    transitions: [{ from: 'active', to: 'revoked' }], canCreate: false, canDelete: false
  };
  const item = { subject: 'worker-1', relation: 'viewer', objectType: 'visits', objectId: 'visit-2',
    status: 'active', resourceId: 'grant', version: 4 };

  beforeEach(async () => {
    const paramMap = new BehaviorSubject(convertToParamMap({ featureId: 'r39-f09' }));
    TestBed.configureTestingModule({
      imports: [WorkspaceComponent, HttpClientTestingModule, RouterTestingModule, TranslateModule.forRoot()],
      providers: [
        { provide: ActivatedRoute, useValue: { paramMap } },
        { provide: DbService, useValue: {} },
        { provide: SessionService, useValue: { isOnlineOnly: () => true } }
      ]
    });
    fixture = TestBed.createComponent(WorkspaceComponent);
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne(api + 'catalog').flush({ features: [feature] });
    await Promise.resolve();
    http.expectOne(req => req.url === api + feature.slug && req.params.get('cursor') === '').flush({ items: [item] });
    await fixture.componentInstance.loaded;
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    http.verify();
  });

  it('shows the protected scope and clears grants on disconnection before re-authentication', async () => {
    expect(fixture.nativeElement.textContent).to.include('visits/visit-2');
    fixture.componentInstance.clearRelationships();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.to.include('worker-1');
    const retry = fixture.componentInstance.retry();
    http.expectOne(api + 'catalog').flush({ features: [] });
    await retry;
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).to.include('prod.error');
    expect(fixture.nativeElement.textContent).not.to.include('worker-1');
  });

  it('revokes the displayed grant version and discards stale results on a conflict', async () => {
    fixture.nativeElement.querySelector('article button').click();
    const update = http.expectOne(api + feature.slug + '/grant');
    expect(update.request.body).to.deep.equal({ expectedVersion: 4, status: 'revoked' });
    expect(update.request.headers.get('X-CHT-Request')).to.equal('1');
    expect(update.request.headers.has('Idempotency-Key')).to.equal(true);
    update.flush({}, { status: 409, statusText: 'Conflict' });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).to.include('prod.conflict');
    expect(fixture.nativeElement.textContent).not.to.include('worker-1');
  });
});
