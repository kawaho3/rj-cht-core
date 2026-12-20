import { Routes } from '@angular/router';
import { ProdFeatureF25Component } from './r39-f25.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F25_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f25',
    component: ProdFeatureF25Component,
  },
];

registerProdFeatureRoutes(R39_F25_ROUTES);
