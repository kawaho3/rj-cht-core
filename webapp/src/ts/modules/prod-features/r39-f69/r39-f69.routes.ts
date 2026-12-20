import { Routes } from '@angular/router';
import { ProdFeatureF69Component } from './r39-f69.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F69_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f69',
    component: ProdFeatureF69Component,
  },
];

registerProdFeatureRoutes(R39_F69_ROUTES);
