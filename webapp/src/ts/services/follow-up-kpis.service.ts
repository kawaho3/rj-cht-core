import { Injectable } from '@angular/core';
import { toLocalIsoDate } from '@medic/calendar-interval';
import { PREFIXES } from '@medic/constants';
import { AuthService } from '@mm-services/auth.service';
import { DbService } from '@mm-services/db.service';
import { SessionService } from '@mm-services/session.service';
import { AjaxDownloadProvider } from '@mm-providers/ajax-download.provider';

export const KPI_PERMISSIONS = ['can_view_analytics', 'can_view_kpi_dashboard'];

export interface FollowUpKpis {
  viewer: string;
  asOf: string;
  instanceWide: boolean;
  activeCases: number;
  completed: number;
  overdue: number;
  canExport: boolean;
}

@Injectable({ providedIn: 'root' })
export class FollowUpKpisService {
  constructor(
    private readonly auth: AuthService,
    private readonly session: SessionService,
    private readonly db: DbService,
    private readonly download: AjaxDownloadProvider
  ) {}

  private canExport() {
    return this.auth.any([['can_export_kpi_dashboard'], ['can_export_all']]);
  }

  private checkViewer(viewer: string, instanceWide: boolean) {
    if (viewer !== this.session.userCtx()?.name || instanceWide !== this.session.isOnlineOnly()) {
      throw new Error('KPI dashboard session changed');
    }
  }

  async get(): Promise<FollowUpKpis> {
    const username = this.session.userCtx()?.name;
    if (!username || !await this.auth.has(KPI_PERMISSIONS)) {
      throw new Error('KPI dashboard access denied');
    }

    // DbService selects the existing user database for offline roles. Never force a remote query.
    const instanceWide = this.session.isOnlineOnly();
    const scope = instanceWide ? null : PREFIXES.COUCH_USER + username;
    const asOf = toLocalIsoDate(Date.now());
    const [result, canExport] = await Promise.all([
      this.db.get().query('medic-client/follow_up_kpis', {
        startkey: [scope],
        endkey: [scope, {}],
        reduce: true,
        group: true
      }),
      this.canExport()
    ]);

    this.checkViewer(username, instanceWide);
    const snapshot = { viewer: username, asOf, instanceWide, activeCases: 0, completed: 0, overdue: 0, canExport };
    for (const { key: [, metric, value], value: count } of result.rows) {
      if (metric === 'case') {
        snapshot.activeCases++;
      } else if (metric === 'completed') {
        snapshot.completed += count;
      } else if (metric === 'due' && value < asOf) {
        snapshot.overdue += count;
      }
    }
    return snapshot;
  }

  async exportCsv(snapshot: FollowUpKpis) {
    if (!snapshot.canExport || !await this.auth.has(KPI_PERMISSIONS) || !await this.canExport()) {
      throw new Error('KPI export access denied');
    }
    this.checkViewer(snapshot.viewer, snapshot.instanceWide);
    const scope = snapshot.instanceWide ? 'instance' : 'personal';
    const csv = [
      'as_of,scope,active_cases,completed_follow_ups,overdue_work',
      [snapshot.asOf, scope, snapshot.activeCases, snapshot.completed, snapshot.overdue].join(','),
      ''
    ].join('\r\n');

    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    try {
      this.download.download(url, `follow-up-kpis-${snapshot.asOf}.csv`);
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 0);
    }
  }
}
