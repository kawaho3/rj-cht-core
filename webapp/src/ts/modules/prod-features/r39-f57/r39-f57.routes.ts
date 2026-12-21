import { Routes } from '@angular/router';
import { ProdFeatureF57Component } from './r39-f57.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F57_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f57',
    component: ProdFeatureF57Component,
  },
];

registerProdFeatureRoutes(R39_F57_ROUTES);
