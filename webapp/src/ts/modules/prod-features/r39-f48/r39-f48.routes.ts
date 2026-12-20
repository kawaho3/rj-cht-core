import { Routes } from '@angular/router';
import { ProdFeatureF48Component } from './r39-f48.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F48_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f48',
    component: ProdFeatureF48Component,
  },
];

registerProdFeatureRoutes(R39_F48_ROUTES);
