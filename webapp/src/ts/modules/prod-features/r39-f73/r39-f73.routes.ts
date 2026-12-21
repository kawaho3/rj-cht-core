import { Routes } from '@angular/router';
import { ProdFeatureF73Component } from './r39-f73.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F73_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f73',
    component: ProdFeatureF73Component,
  },
];

registerProdFeatureRoutes(R39_F73_ROUTES);
