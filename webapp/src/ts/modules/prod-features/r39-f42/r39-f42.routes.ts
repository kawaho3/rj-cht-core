import { Routes } from '@angular/router';
import { ProdFeatureF42Component } from './r39-f42.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F42_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f42',
    component: ProdFeatureF42Component,
  },
];

registerProdFeatureRoutes(R39_F42_ROUTES);
