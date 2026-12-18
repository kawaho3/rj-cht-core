import { Component, OnInit } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';

import { LocalizeNumberPipe } from '@mm-pipes/number.pipe';
import { FollowUpKpis, FollowUpKpisService } from '@mm-services/follow-up-kpis.service';

@Component({
  templateUrl: './kpi-dashboard.component.html',
  styleUrl: './kpi-dashboard.component.less',
  imports: [TranslatePipe, LocalizeNumberPipe]
})
export class KpiDashboardComponent implements OnInit {
  readonly metrics = [
    { key: 'activeCases', icon: 'users' },
    { key: 'completed', icon: 'check-circle' },
    { key: 'overdue', icon: 'clock-o' }
  ] as const;

  snapshot?: FollowUpKpis;
  loading = false;
  exporting = false;
  error = false;

  constructor(private readonly kpis: FollowUpKpisService) {}

  ngOnInit() {
    return this.refresh();
  }

  async refresh() {
    this.loading = true;
    this.error = false;
    this.snapshot = undefined;
    try {
      this.snapshot = await this.kpis.get();
    } catch {
      this.error = true;
    } finally {
      this.loading = false;
    }
  }

  async exportCsv() {
    if (!this.snapshot?.canExport || this.exporting) {
      return;
    }
    this.exporting = true;
    try {
      await this.kpis.exportCsv(this.snapshot);
    } catch {
      this.snapshot = undefined;
      this.error = true;
    } finally {
      this.exporting = false;
    }
  }
}
