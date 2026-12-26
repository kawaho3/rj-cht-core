import { NgIf } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, Input, OnChanges, OnDestroy } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { SessionService } from '@mm-services/session.service';

interface Payment {
  status: string;
  amount_paise: number;
  currency: string;
  short_url?: string;
}

@Component({
  selector: 'mm-visit-payment',
  imports: [NgIf, TranslatePipe],
  template: `
    <section *ngIf="session.isAdmin() && visitId" [attr.aria-busy]="busy">
      <button type="button" class="btn btn-default" [disabled]="busy" (click)="load()">
        {{ (state ? 'sync.retry' : 'visit.payment.check') | translate }}
      </button>
      <span *ngIf="state" role="status">{{ ('visit.payment.' + state) | translate }} {{ amount }}</span>
      <a *ngIf="checkout" [href]="checkout" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">
        {{ 'visit.payment.open' | translate }}
      </a>
    </section>
  `
})
export class VisitPaymentComponent implements OnChanges, OnDestroy {
  @Input() visitId = '';
  state = '';
  amount = '';
  checkout = '';
  busy = false;
  private request?: Subscription;

  constructor(private readonly http: HttpClient, readonly session: SessionService) { }

  ngOnChanges() {
    this.clear();
  }

  ngOnDestroy() {
    this.clear();
  }

  private clear() {
    this.request?.unsubscribe();
    this.busy = false;
    this.amount = '';
    this.checkout = '';
    this.state = '';
  }

  load() {
    this.clear();
    if (!this.visitId || !this.session.isAdmin()) {
      return;
    }
    this.busy = true;
    this.state = 'loading';
    this.request = this.http.get<Payment>('/api/v1/visit-payments/' + encodeURIComponent(this.visitId)).subscribe({
      next: payment => {
        this.busy = false;
        if (!this.session.isAdmin() || !Number.isSafeInteger(payment?.amount_paise) ||
            payment.amount_paise < 100 || payment.currency !== 'INR' ||
            !['queued', 'pending', 'paid', 'cancelled', 'expired', 'void'].includes(payment.status)) {
          this.state = 'unavailable';
          return;
        }
        this.state = payment.status;
        this.amount = 'INR ' + (payment.amount_paise / 100).toFixed(2);
        if (payment.status === 'pending' && payment.short_url &&
            /^https:\/\/rzp\.io\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+$/.test(payment.short_url)) {
          this.checkout = payment.short_url;
        }
      },
      error: err => {
        this.busy = false;
        if (err.status === 0) {
          this.state = 'offline';
        } else if (err.status === 404) {
          this.state = 'empty';
        } else {
          this.state = 'unavailable';
        }
      }
    });
  }
}
