import { Routes } from '@angular/router';
import { ProdFeatureF03Component } from './r39-f03.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F03_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f03',
    component: ProdFeatureF03Component,
  },
];

registerProdFeatureRoutes(R39_F03_ROUTES);
