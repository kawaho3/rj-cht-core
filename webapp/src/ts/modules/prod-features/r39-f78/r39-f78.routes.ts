import { Routes } from '@angular/router';
import { ProdFeatureF78Component } from './r39-f78.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F78_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f78',
    component: ProdFeatureF78Component,
  },
];

registerProdFeatureRoutes(R39_F78_ROUTES);
