import { Routes } from '@angular/router';
import { ProdFeatureF20Component } from './r39-f20.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F20_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f20',
    component: ProdFeatureF20Component,
  },
];

registerProdFeatureRoutes(R39_F20_ROUTES);
