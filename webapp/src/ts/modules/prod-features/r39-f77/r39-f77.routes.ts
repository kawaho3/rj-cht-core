import { Routes } from '@angular/router';
import { ProdFeatureF77Component } from './r39-f77.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F77_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f77',
    component: ProdFeatureF77Component,
  },
];

registerProdFeatureRoutes(R39_F77_ROUTES);
