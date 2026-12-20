import { Routes } from '@angular/router';
import { ProdFeatureF01Component } from './r39-f01.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F01_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f01',
    component: ProdFeatureF01Component,
  },
];

registerProdFeatureRoutes(R39_F01_ROUTES);
