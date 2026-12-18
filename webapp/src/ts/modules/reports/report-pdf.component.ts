import { DOCUMENT } from '@angular/common';
import { Component, Inject, Input, OnDestroy, OnInit, ViewEncapsulation } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { AuthService } from '@mm-services/auth.service';
import { DbService } from '@mm-services/db.service';
import { DOC_IDS } from '@medic/constants';

interface ReportField {
  label: string;
  value?: string | number | boolean;
  depth?: number;
  imagePath?: string;
}

interface FormattedReport {
  _id: string;
  content_type: string;
  reported_date: number;
  subject?: { name?: string; type?: string; value?: string };
  fields: ReportField[] | { data?: ReportField[] };
}

type PrepareImage = (blob: Blob, alt: string) => Promise<HTMLImageElement | undefined>;

@Component({
  selector: 'mm-report-pdf',
  templateUrl: './report-pdf.component.html',
  styleUrl: './report-pdf.component.css',
  encapsulation: ViewEncapsulation.None,
  imports: [TranslatePipe],
})
export class ReportPdfComponent implements OnInit, OnDestroy {
  @Input({ required: true }) report!: FormattedReport;
  @Input({ required: true }) title!: string;

  canExport = false;
  preparing = false;
  failed = false;

  private readonly permissions = [
    ['can_view_reports', 'can_export_messages'],
    ['can_view_reports', 'can_export_all'],
  ];

  private cleanup?: () => void;

  constructor(
    @Inject(DOCUMENT) private readonly document: Document,
    private readonly auth: AuthService,
    private readonly db: DbService,
    private readonly translate: TranslateService,
  ) {}

  async ngOnInit() {
    this.canExport = await this.auth.any(this.permissions);
  }

  ngOnDestroy() {
    this.cleanup?.();
  }

  async print() {
    const browser = this.document.defaultView;
    if (!browser || !this.canExport || this.preparing || this.cleanup) {
      return;
    }

    this.preparing = true;
    this.failed = false;
    const report = this.report;
    const title = this.title;
    const article = this.document.createElement('article');
    const imageUrls: string[] = [];
    const cleanup = () => {
      browser.removeEventListener('afterprint', cleanup);
      if (article.isConnected) {
        article.remove();
        this.document.body.classList.remove('report-pdf-printing');
      }
      imageUrls.splice(0).forEach(url => URL.revokeObjectURL(url));
      if (this.cleanup === cleanup) {
        this.cleanup = undefined;
      }
    };
    this.cleanup = cleanup;

    try {
      this.canExport = await this.auth.any(this.permissions);
      if (!this.canExport || this.cleanup !== cleanup) {
        cleanup();
        return;
      }

      const prepareImage: PrepareImage = async (blob, alt) => {
        if (this.cleanup !== cleanup) {
          return;
        }
        if (!blob.type.startsWith('image/')) {
          throw new Error('Expected an image attachment');
        }
        const image = this.document.createElement('img');
        image.alt = alt;
        image.src = URL.createObjectURL(blob);
        imageUrls.push(image.src);
        await image.decode();
        return image;
      };

      article.className = 'report-pdf-document';
      article.dir = this.document.documentElement.dir || 'auto';
      article.append(
        await this.renderHeader(report, title, prepareImage),
        await this.renderFields(report, prepareImage),
      );
      if (this.cleanup !== cleanup || report !== this.report) {
        cleanup();
        return;
      }

      this.document.body.append(article);
      this.document.body.classList.add('report-pdf-printing');
      browser.addEventListener('afterprint', cleanup, { once: true });
      browser.print();
    } catch {
      if (this.cleanup === cleanup) {
        cleanup();
        this.failed = true;
      }
    } finally {
      this.preparing = false;
    }
  }

  private async renderHeader(report: FormattedReport, title: string, prepareImage: PrepareImage) {
    const db = this.db.get();
    const branding = await db.get(DOC_IDS.BRANDING).catch(error => {
      if (error.status !== 404) {
        throw error;
      }
    });
    const header = this.document.createElement('header');
    const logo = branding?.resources?.logo;
    if (logo) {
      const image = await prepareImage(await db.getAttachment(DOC_IDS.BRANDING, logo), '');
      if (image) {
        header.append(image);
      }
    }
    const brandName = this.document.createElement('p');
    brandName.textContent = branding?.title || 'RJ CHT Core';
    const heading = this.document.createElement('h1');
    heading.textContent = title;
    header.append(brandName, heading);

    const subject = report.subject?.type === 'name' && report.subject.value || report.subject?.name;
    if (subject) {
      const name = this.document.createElement('p');
      name.textContent = subject;
      header.append(name);
    }
    if (Number.isFinite(report.reported_date)) {
      const date = this.document.createElement('p');
      const label = this.translate.instant('reported_date');
      date.textContent = `${label}: ${new Date(report.reported_date).toLocaleString()}`;
      header.append(date);
    }
    return header;
  }

  private async renderFields(report: FormattedReport, prepareImage: PrepareImage) {
    const db = this.db.get();
    const fields = Array.isArray(report.fields) ? report.fields : report.fields?.data;
    const list = this.document.createElement('dl');
    for (const field of fields || []) {
      const item = this.document.createElement('div');
      item.style.marginInlineStart = `${(field.depth || 0) * 0.75}em`;
      const label = this.document.createElement('dt');
      label.textContent = report.content_type === 'xml' ? this.translate.instant(field.label) : field.label;
      const value = this.document.createElement('dd');
      if (field.imagePath) {
        const image = await prepareImage(await db.getAttachment(report._id, field.imagePath), label.textContent || '');
        if (image) {
          value.append(image);
        }
      } else if (field.value !== undefined && field.value !== null) {
        value.textContent = String(field.value);
      }
      item.append(label, value);
      list.append(item);
    }
    return list;
  }
}
