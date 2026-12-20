import { Routes } from '@angular/router';
import { ProdFeatureF39Component } from './r39-f39.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F39_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f39',
    component: ProdFeatureF39Component,
  },
];

registerProdFeatureRoutes(R39_F39_ROUTES);
