import { Routes } from '@angular/router';
import { ProdFeatureF55Component } from './r39-f55.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F55_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f55',
    component: ProdFeatureF55Component,
  },
];

registerProdFeatureRoutes(R39_F55_ROUTES);
