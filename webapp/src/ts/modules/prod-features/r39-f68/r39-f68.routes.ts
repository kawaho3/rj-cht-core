import { Routes } from '@angular/router';
import { ProdFeatureF68Component } from './r39-f68.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F68_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f68',
    component: ProdFeatureF68Component,
  },
];

registerProdFeatureRoutes(R39_F68_ROUTES);
