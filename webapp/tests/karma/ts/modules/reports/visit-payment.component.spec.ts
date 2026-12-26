import { expect } from 'chai';
import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { TranslateModule } from '@ngx-translate/core';
import { SessionService } from '@mm-services/session.service';
import { VisitPaymentComponent } from '@mm-modules/reports/visit-payment.component';

describe('Visit payment status', () => {
  const path = '/api/v1/visit-payments/visit-one';
  const pending = { status: 'pending', amount_paise: 3560, currency: 'INR', short_url: 'https://rzp.io/i/abc' };
  let admin: boolean;
  const setup = () => {
    admin = true;
    TestBed.configureTestingModule({
      imports: [VisitPaymentComponent, HttpClientTestingModule, TranslateModule.forRoot()],
      providers: [{ provide: SessionService, useValue: { isAdmin: () => admin } }]
    });
    const fixture = TestBed.createComponent(VisitPaymentComponent);
    fixture.componentRef.setInput('visitId', 'visit-one');
    fixture.detectChanges();
    return { fixture, subject: fixture.componentInstance, http: TestBed.inject(HttpTestingController) };
  };

  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('shows a verified checkout only while pending, then removes it on refresh and capture', () => {
    const { fixture, subject, http } = setup();
    fixture.nativeElement.querySelector('button').click();
    expect(subject.busy).to.equal(true);
    http.expectOne(path).flush(pending);
    fixture.detectChanges();
    const link = fixture.nativeElement.querySelector('a');
    expect(link.href).to.equal(pending.short_url);
    expect(link.rel).to.equal('noopener noreferrer');
    expect(subject.amount).to.equal('INR 35.60');
    subject.load();
    expect(subject.checkout).to.equal('');
    http.expectOne(path).flush({ ...pending, status: 'paid' });
    fixture.detectChanges();
    expect(subject.state).to.equal('paid');
    expect(fixture.nativeElement.querySelector('a')).to.equal(null);
  });

  it('cancels stale requests when the report changes and refuses access after logout', () => {
    const { fixture, subject, http } = setup();
    subject.load();
    const old = http.expectOne(path);
    fixture.componentRef.setInput('visitId', 'visit-two');
    fixture.detectChanges();
    expect(old.cancelled).to.equal(true);
    admin = false;
    subject.load();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('button')).to.equal(null);
    expect(subject.amount).to.equal('');
  });

  it('clears sensitive state on failure and never renders untrusted destinations', () => {
    const { subject, http } = setup();
    subject.load();
    http.expectOne(path).flush({ ...pending, short_url: 'https://rzp.io.example.org/i/abc' });
    expect(subject.checkout).to.equal('');
    for (const [status, state] of [[404, 'empty'], [403, 'unavailable'], [503, 'unavailable']] as const) {
      subject.load();
      http.expectOne(path).flush({}, { status, statusText: 'Rejected' });
      expect(subject.state).to.equal(state);
      expect(subject.amount).to.equal('');
    }
    subject.load();
    http.expectOne(path).error(new ProgressEvent('error'));
    expect(subject.state).to.equal('offline');
    expect(subject.busy).to.equal(false);
  });
});
