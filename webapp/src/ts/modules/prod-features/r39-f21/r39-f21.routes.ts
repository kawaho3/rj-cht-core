import { Routes } from '@angular/router';
import { ProdFeatureF21Component } from './r39-f21.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F21_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f21',
    component: ProdFeatureF21Component,
  },
];

registerProdFeatureRoutes(R39_F21_ROUTES);
