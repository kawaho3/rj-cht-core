import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { expect } from 'chai';
import sinon from 'sinon';

import { ReportPdfComponent } from '@mm-modules/reports/report-pdf.component';
import { AuthService } from '@mm-services/auth.service';
import { DbService } from '@mm-services/db.service';

const signaturePng = 'iVBORw0KGgoAAAANSUhEUgAAABgAAAAMCAIAAAD3UuoiAAAAaUlEQVR4nGP8//8/AzUAE1VMIcogUXlj6hhELPiP' +
  'CkTkjDC5aIJYAYqLROWNXz88S6Rf0AALmikkaYZb+frhWYTXkN2P6SM4W0TOCI6QvcZCvHMg9uNUhissiQlg9MAmNWiwAsb/VMoiAOwNzdleNmuF' +
  'AAAAAElFTkSuQmCC';

describe('Report PDF export', () => {
  let fixture: ComponentFixture<ReportPdfComponent>;
  let authorize: sinon.SinonStub;
  let getAttachment: sinon.SinonStub;
  let print: sinon.SinonStub;

  beforeEach(() => {
    const image = new Blob([Uint8Array.from(atob(signaturePng), char => char.charCodeAt(0))], { type: 'image/png' });
    authorize = sinon.stub().resolves(true);
    getAttachment = sinon.stub().resolves(image);
    print = sinon.stub(window, 'print');
    const getBranding = sinon.stub().withArgs('branding')
      .resolves({ title: 'Sample Clinic', resources: { logo: 'logo.png' } });
    TestBed.configureTestingModule({
      imports: [ReportPdfComponent, TranslateModule.forRoot()],
      providers: [
        { provide: AuthService, useValue: { any: authorize } },
        {
          provide: DbService,
          useValue: {
            get: () => ({ get: getBranding, getAttachment }),
          },
        },
      ],
    });
    fixture = TestBed.createComponent(ReportPdfComponent);
    fixture.componentRef.setInput('title', 'Synthetic visit receipt');
    fixture.componentRef.setInput('report', {
      _id: 'synthetic-visit',
      content_type: 'xml',
      reported_date: 1796835000000,
      subject: { name: 'Sample Patient' },
      fields: [
        { label: 'Summary', value: '<img src=x>' },
        { label: 'Paid', value: false },
        { label: 'Signature', imagePath: 'user-file-signature.png' },
      ],
    });
  });

  afterEach(() => {
    fixture.destroy();
    sinon.restore();
  });

  const start = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  it('prepares only the selected report with decoded branding and signature images', async () => {
    await start();
    await fixture.componentInstance.print();

    const article = document.querySelector('.report-pdf-document');
    expect(print.callCount).to.equal(1);
    expect(document.body.classList.contains('report-pdf-printing')).to.equal(true);
    expect(article?.textContent).to.include('Sample Clinic');
    expect(article?.textContent).to.include('Synthetic visit receipt');
    expect(article?.textContent).to.include('Sample Patient');
    expect(article?.textContent).to.include('<img src=x>');
    expect(article?.textContent).to.include('false');
    expect(getAttachment.args).to.deep.equal([
      ['branding', 'logo.png'],
      ['synthetic-visit', 'user-file-signature.png'],
    ]);
    expect(Array.from(article!.querySelectorAll('img'), image => image.naturalWidth)).to.deep.equal([24, 24]);

    window.dispatchEvent(new Event('afterprint'));
    expect(document.querySelector('.report-pdf-document')).to.equal(null);
    expect(document.body.classList.contains('report-pdf-printing')).to.equal(false);
  });

  it('hides export when the user lacks report and export permissions', async () => {
    authorize.resolves(false);
    await start();

    expect(fixture.nativeElement.querySelector('button')).to.equal(null);
    await fixture.componentInstance.print();
    expect(print.called).to.equal(false);
    expect(getAttachment.called).to.equal(false);
    expect(authorize.firstCall.args[0]).to.deep.equal([
      ['can_view_reports', 'can_export_messages'],
      ['can_view_reports', 'can_export_all'],
    ]);
  });

  it('rechecks permission before reading attachments', async () => {
    authorize.onSecondCall().resolves(false);
    await start();
    await fixture.componentInstance.print();

    expect(print.called).to.equal(false);
    expect(getAttachment.called).to.equal(false);
  });

  it('shows an error and leaves no print document if a saved signature is unavailable', async () => {
    getAttachment.withArgs('synthetic-visit', 'user-file-signature.png').rejects({ status: 404 });
    await start();
    await fixture.componentInstance.print();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[role="alert"]')).to.exist;
    expect(document.querySelector('.report-pdf-document')).to.equal(null);
    expect(print.called).to.equal(false);
  });
});
