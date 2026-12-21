import { Routes } from '@angular/router';
import { ProdFeatureF33Component } from './r39-f33.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F33_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f33',
    component: ProdFeatureF33Component,
  },
];

registerProdFeatureRoutes(R39_F33_ROUTES);
