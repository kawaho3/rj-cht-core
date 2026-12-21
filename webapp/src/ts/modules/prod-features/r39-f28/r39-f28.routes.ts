import { Routes } from '@angular/router';
import { ProdFeatureF28Component } from './r39-f28.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F28_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f28',
    component: ProdFeatureF28Component,
  },
];

registerProdFeatureRoutes(R39_F28_ROUTES);
