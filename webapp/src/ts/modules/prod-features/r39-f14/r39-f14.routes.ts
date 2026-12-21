import { Routes } from '@angular/router';
import { ProdFeatureF14Component } from './r39-f14.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F14_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f14',
    component: ProdFeatureF14Component,
  },
];

registerProdFeatureRoutes(R39_F14_ROUTES);
