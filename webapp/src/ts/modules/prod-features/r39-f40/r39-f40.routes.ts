import { Routes } from '@angular/router';
import { ProdFeatureF40Component } from './r39-f40.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F40_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f40',
    component: ProdFeatureF40Component,
  },
];

registerProdFeatureRoutes(R39_F40_ROUTES);
