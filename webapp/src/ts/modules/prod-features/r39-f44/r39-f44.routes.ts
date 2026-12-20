import { Routes } from '@angular/router';
import { ProdFeatureF44Component } from './r39-f44.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F44_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f44',
    component: ProdFeatureF44Component,
  },
];

registerProdFeatureRoutes(R39_F44_ROUTES);
