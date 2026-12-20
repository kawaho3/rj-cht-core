import { Routes } from '@angular/router';
import { ProdFeatureF65Component } from './r39-f65.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F65_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f65',
    component: ProdFeatureF65Component,
  },
];

registerProdFeatureRoutes(R39_F65_ROUTES);
