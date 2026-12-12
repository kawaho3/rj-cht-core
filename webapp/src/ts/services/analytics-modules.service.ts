import { Injectable } from '@angular/core';

import { SettingsService } from '@mm-services/settings.service';
import { TargetAggregatesService } from '@mm-services/target-aggregates.service';
import { AuthService } from '@mm-services/auth.service';
import { KPI_PERMISSIONS } from '@mm-services/follow-up-kpis.service';

export const AGGREGATE_TARGETS_ID = 'target-aggregates';
export const TARGETS_ID = 'targets';
export const KPI_DASHBOARD_ID = 'kpi-dashboard';

@Injectable({
  providedIn: 'root'
})
export class AnalyticsModulesService {
  constructor(
    private settingsService: SettingsService,
    private targetAggregatesService: TargetAggregatesService,
    private authService: AuthService,
  ) { }

  private getTargetsModule(settings) {
    return {
      id: TARGETS_ID,
      label: 'analytics.targets',
      route: ['/', 'analytics', 'targets'],
      available: () => !!(settings.tasks && settings.tasks.targets)
    };
  }

  private getTargetAggregatesModule (settings, isAggregateEnabled) {
    return {
      id: AGGREGATE_TARGETS_ID,
      label: 'analytics.target.aggregates',
      route: ['/', 'analytics', 'target-aggregates'],
      available: () => !!(settings?.tasks?.targets && isAggregateEnabled)
    };
  }

  private getModules(settings, isAggregateEnabled, canViewKpis: boolean) {
    return [
      this.getTargetsModule(settings),
      this.getTargetAggregatesModule(settings, isAggregateEnabled),
      {
        id: KPI_DASHBOARD_ID,
        label: 'analytics.kpis.title',
        route: ['/', 'analytics', KPI_DASHBOARD_ID],
        available: () => canViewKpis
      },
    ].filter(module => module.available());
  }

  get() {
    return Promise
      .all([
        this.settingsService.get(),
        this.targetAggregatesService.isEnabled(),
        this.authService.has(KPI_PERMISSIONS),
      ])
      .then(([settings, isAggregateEnabled, canViewKpis]) => {
        const modules = this.getModules(settings, isAggregateEnabled, canViewKpis);
        console.debug('AnalyticsModules. Enabled modules: ', modules.map(module => module.label));
        return modules;
      });
  }

}
