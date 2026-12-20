import { Routes } from '@angular/router';
import { ProdFeatureF15Component } from './r39-f15.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F15_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f15',
    component: ProdFeatureF15Component,
  },
];

registerProdFeatureRoutes(R39_F15_ROUTES);
