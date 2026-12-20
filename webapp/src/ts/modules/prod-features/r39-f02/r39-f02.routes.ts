import { Routes } from '@angular/router';
import { ProdFeatureF02Component } from './r39-f02.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F02_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f02',
    component: ProdFeatureF02Component,
  },
];

registerProdFeatureRoutes(R39_F02_ROUTES);
