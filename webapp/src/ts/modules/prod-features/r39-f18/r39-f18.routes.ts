import { Routes } from '@angular/router';
import { ProdFeatureF18Component } from './r39-f18.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F18_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f18',
    component: ProdFeatureF18Component,
  },
];

registerProdFeatureRoutes(R39_F18_ROUTES);
