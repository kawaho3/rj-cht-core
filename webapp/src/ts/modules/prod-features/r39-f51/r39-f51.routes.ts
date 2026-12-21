import { Routes } from '@angular/router';
import { ProdFeatureF51Component } from './r39-f51.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F51_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f51',
    component: ProdFeatureF51Component,
  },
];

registerProdFeatureRoutes(R39_F51_ROUTES);
