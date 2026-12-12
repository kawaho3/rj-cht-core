import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { expect } from 'chai';
import sinon from 'sinon';
import { v7 as uuid } from 'uuid';

import { KpiDashboardComponent } from '@mm-modules/analytics/kpi-dashboard.component';
import { AjaxDownloadProvider } from '@mm-providers/ajax-download.provider';
import { AuthService } from '@mm-services/auth.service';
import { DbService } from '@mm-services/db.service';
import { FollowUpKpisService } from '@mm-services/follow-up-kpis.service';
import { FormatNumberService } from '@mm-services/format-number.service';
import { SessionService } from '@mm-services/session.service';

// Use the deployed map/reduce functions with a real browser database, including both users in the same fixture.
const PouchDB = require('pouchdb-browser').default;
const view = {
  map: require('!!raw-loader!../../../../../../ddocs/medic-db/medic-client/views/follow_up_kpis/map.js').default,
  reduce: require('!!raw-loader!../../../../../../ddocs/medic-db/medic-client/views/follow_up_kpis/reduce').default,
};
const outcomes = {
  map: require('!!raw-loader!../../../../../../ddocs/medic-db/medic-client/views/follow_up_outcomes/map.js').default,
  reduce: require('!!raw-loader!../../../../../../ddocs/medic-db/medic-client/views/follow_up_outcomes/reduce').default,
};
const task = (user, owner, state, dueDate?, forId?) => ({
  _id: uuid(),
  type: 'task',
  user: 'org.couchdb.user:' + user,
  owner,
  state,
  emission: { dueDate, forId },
});
const visit = (user, person, outcome = 'completed', reported = 200) => {
  const source = uuid();
  const action = { type: 'report', form: 'outpatient_outcome', content: { source_id: source } };
  return [
    { ...task(user, person, 'Completed'), emission: { forId: person, actions: [action] } },
    { _id: source, type: 'data_record', form: 'outpatient_appointment', reported_date: 100,
      fields: { patient_uuid: person, appointment_date: '2026-04-01' } },
    { _id: uuid(), type: 'data_record', form: 'outpatient_outcome', reported_date: reported,
      fields: { patient_uuid: person, appointment_id: source, outcome } },
  ];
};
const seed = () => [
  task('asha', 'household', 'Ready', '2026-04-05', 'case-a'),
  task('asha', 'household', 'Ready', '2026-04-05', 'case-a'),
  task('asha', 'case-b', 'Ready', '2026-04-06'),
  task('asha', 'case-b', 'Ready', '2026-04-07'),
  task('asha', 'case-b', 'Ready', '2026-04-08'),
  task('asha', 'case-b', 'Ready', '2026-02-30'),
  ...visit('asha', 'case-a'),
  ...visit('asha', 'case-c'),
  ...visit('asha', 'case-c'),
  ...visit('asha', 'case-d'),
  ...visit('asha', 'case-d', 'cancelled'),
  ...visit('asha', 'case-d', 'pending'),
  ...visit('asha', 'case-d', 'completed', 90),
  task('asha', 'unrelated', 'Completed'),
  task('asha', 'case-d', 'Failed', '2026-04-02'),
  task('asha', 'case-e', 'Cancelled', '2026-04-02'),
  task('asha', 'case-f', 'Draft', '2026-04-09'),
  task('lee', 'case-a', 'Ready', '2026-04-04'),
  task('lee', 'case-g', 'Ready', '2026-04-05'),
  task('lee', 'case-h', 'Ready', '2026-04-06'),
  ...visit('lee', 'case-h'),
  { ...task('asha', 'case-i', 'Ready'), emission: { deleted: true } },
  { ...task('asha', 'case-j', 'Completed'), type: 'data_record' },
];

describe('KPI dashboard', () => {
  let db;
  let dbService;
  let session;
  let auth;
  let download;
  let refresh;
  let exportCsv;
  let fixture: ComponentFixture<KpiDashboardComponent>;
  let service: FollowUpKpisService;

  const find = selector => fixture.nativeElement.querySelector(selector);
  const totals = () => Array.from(
    fixture.nativeElement.querySelectorAll('article strong'),
    (el: Element) => el.textContent?.trim()
  );

  beforeEach(async () => {
    sinon.stub(Date, 'now').returns(new Date(2026, 3, 7, 0, 1).getTime());
    db = new PouchDB('dashboard-' + uuid());
    await db.put({ _id: '_design/medic-client', views: { follow_up_kpis: view, follow_up_outcomes: outcomes } });
    await db.bulkDocs(seed());
    dbService = { get: sinon.stub().returns(db) };
    session = { userCtx: sinon.stub().returns({ name: 'asha' }), isOnlineOnly: sinon.stub().returns(false) };
    auth = { has: sinon.stub().resolves(true), any: sinon.stub().resolves(true) };
    download = sinon.stub();
    await TestBed.configureTestingModule({
      imports: [KpiDashboardComponent, TranslateModule.forRoot()],
      providers: [
        { provide: SessionService, useValue: session },
        { provide: AuthService, useValue: auth },
        { provide: DbService, useValue: dbService },
        { provide: FormatNumberService, useValue: { localize: value => value } },
        { provide: AjaxDownloadProvider, useValue: { download } }
      ]
    }).compileComponents();
    service = TestBed.inject(FollowUpKpisService);
    fixture = TestBed.createComponent(KpiDashboardComponent);
    refresh = sinon.spy(fixture.componentInstance, 'refresh');
    exportCsv = sinon.spy(fixture.componentInstance, 'exportCsv');
  });

  afterEach(async () => {
    sinon.restore();
    await db.destroy();
  });

  const render = async () => {
    fixture.detectChanges();
    // IndexedDB may still be reading the view after Angular considers the fixture stable.
    await refresh.lastCall.returnValue;
    await exportCsv.lastCall?.returnValue;
    await fixture.whenStable();
    fixture.detectChanges();
  };

  [
    { online: false, scope: 'personal', expected: ['2', '4', '3'] },
    { online: true, scope: 'instance', expected: ['4', '5', '6'] }
  ].forEach(({ online, scope, expected }) => {
    it(`exports only the displayed ${scope} totals, even when the underlying data changes`, async () => {
      session.isOnlineOnly.returns(online);
      const create = sinon.spy(URL, 'createObjectURL');
      const revoke = sinon.spy(URL, 'revokeObjectURL');
      await render();
      expect(auth.has.args[0][0]).to.deep.equal(['can_view_analytics', 'can_view_kpi_dashboard']);
      expect(auth.any.args[0][0]).to.deep.equal([['can_export_kpi_dashboard'], ['can_export_all']]);
      expect(dbService.get.args).to.deep.equal([[]]);
      expect(find('.scope').textContent).to.include('analytics.kpis.' + scope);
      expect(totals()).to.deep.equal(expected);
      await db.bulkDocs(visit('asha', 'case-new'));

      find('.export').click();
      await render();

      const csv = await (create.lastCall.args[0] as Blob).text();
      expect(csv).to.equal('as_of,scope,active_cases,completed_follow_ups,overdue_work\r\n' +
        `2026-04-07,${scope},${expected.join(',')}\r\n`);
      expect(download.args).to.deep.equal([[create.lastCall.returnValue, 'follow-up-kpis-2026-04-07.csv']]);
      expect(revoke.calledWithExactly(create.lastCall.returnValue)).to.be.true;
      expect(dbService.get.calledOnce).to.be.true;
      find('.refresh').click();
      await render();
      expect(totals()[1]).to.equal(String(Number(expected[1]) + 1));
    });
  });

  it('counts one completed visit despite duplicate tasks or reports and excludes cancelled visits', async () => {
    const [completed, appointment, report] = visit('asha', 'case-x');
    await db.bulkDocs([
      completed, appointment, report,
      { ...completed, _id: uuid() },
      { ...report, _id: uuid() },
      ...visit('asha', 'case-x', 'cancelled'),
    ]);
    expect((await service.get()).completed).to.equal(5);
    await db.put({ ...report, _id: uuid(), fields: { ...report.fields, outcome: 'cancelled' } });
    expect((await service.get()).completed).to.equal(4);
  });

  it('does not query any database without a session or dashboard permission', async () => {
    session.userCtx.returns(null);
    await expect(service.get()).to.be.rejectedWith('access denied');
    session.userCtx.returns({ name: 'asha' });
    auth.has.resolves(false);
    await render();
    expect(find('[role=alert]')).to.exist;
    expect(totals()).to.be.empty;
    expect(dbService.get.called).to.be.false;
  });

  it('shows an empty scope as three zeroes and hides export for a view-only role', async () => {
    session.userCtx.returns({ name: 'no-tasks' });
    auth.any.resolves(false);
    await render();
    expect(totals()).to.deep.equal(['0', '0', '0']);
    expect(find('.export')).to.be.null;
    await fixture.componentInstance.exportCsv();
    expect(download.called).to.be.false;
  });

  it('rechecks permissions and identity before exporting a snapshot', async () => {
    const snapshot = await service.get();
    auth.any.resolves(false);
    await expect(service.exportCsv(snapshot)).to.be.rejectedWith('access denied');
    auth.any.resolves(true);
    auth.has.resolves(false);
    await expect(service.exportCsv(snapshot)).to.be.rejectedWith('access denied');
    auth.has.resolves(true);
    session.isOnlineOnly.returns(true);
    await expect(service.exportCsv(snapshot)).to.be.rejectedWith('session changed');
    session.isOnlineOnly.returns(false);
    session.userCtx.returns({ name: 'lee' });
    await expect(service.exportCsv(snapshot)).to.be.rejectedWith('session changed');
    expect(download.called).to.be.false;
  });

  it('discards totals if the viewer changes while the query is running', async () => {
    dbService.get.callsFake(() => {
      session.userCtx.returns({ name: 'lee' });
      return db;
    });
    await render();
    expect(find('[role=alert]')).to.exist;
    expect(totals()).to.be.empty;
    expect(find('.export')).to.be.null;
  });

  it('clears stale totals on query failure and allows retry', async () => {
    await render();
    expect(totals()).to.deep.equal(['2', '4', '3']);
    dbService.get.onSecondCall().throws(new Error('Unavailable'));
    find('.refresh').click();
    await render();
    expect(find('[role=alert]')).to.exist;
    expect(find('.export')).to.be.null;
    expect(totals()).to.be.empty;
    find('.refresh').click();
    await render();
    expect(totals()).to.deep.equal(['2', '4', '3']);
  });
});
