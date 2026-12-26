import { Routes } from '@angular/router';
import { ProdFeatureF13Component } from './r39-f13.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F13_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f13',
    component: ProdFeatureF13Component,
  },
];

registerProdFeatureRoutes(R39_F13_ROUTES);
