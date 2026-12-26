import { Routes } from '@angular/router';
import { ProdFeatureF27Component } from './r39-f27.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F27_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f27',
    component: ProdFeatureF27Component,
  },
];

registerProdFeatureRoutes(R39_F27_ROUTES);
