import { Routes } from '@angular/router';
import { ProdFeatureF45Component } from './r39-f45.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F45_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f45',
    component: ProdFeatureF45Component,
  },
];

registerProdFeatureRoutes(R39_F45_ROUTES);
