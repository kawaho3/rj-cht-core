import { Routes } from '@angular/router';
import { ProdFeatureF31Component } from './r39-f31.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F31_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f31',
    component: ProdFeatureF31Component,
  },
];

registerProdFeatureRoutes(R39_F31_ROUTES);
