import { Routes } from '@angular/router';
import { ProdFeatureF74Component } from './r39-f74.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F74_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f74',
    component: ProdFeatureF74Component,
  },
];

registerProdFeatureRoutes(R39_F74_ROUTES);
