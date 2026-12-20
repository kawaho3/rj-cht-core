import { Routes } from '@angular/router';
import { ProdFeatureF09Component } from './r39-f09.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F09_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f09',
    component: ProdFeatureF09Component,
  },
];

registerProdFeatureRoutes(R39_F09_ROUTES);
