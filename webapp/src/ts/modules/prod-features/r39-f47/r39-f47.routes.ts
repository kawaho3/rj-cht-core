import { Routes } from '@angular/router';
import { ProdFeatureF47Component } from './r39-f47.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F47_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f47',
    component: ProdFeatureF47Component,
  },
];

registerProdFeatureRoutes(R39_F47_ROUTES);
