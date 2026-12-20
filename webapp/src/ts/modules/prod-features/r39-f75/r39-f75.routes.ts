import { Routes } from '@angular/router';
import { ProdFeatureF75Component } from './r39-f75.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F75_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f75',
    component: ProdFeatureF75Component,
  },
];

registerProdFeatureRoutes(R39_F75_ROUTES);
