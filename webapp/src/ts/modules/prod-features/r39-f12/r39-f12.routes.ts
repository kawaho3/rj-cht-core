import { Routes } from '@angular/router';
import { ProdFeatureF12Component } from './r39-f12.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F12_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f12',
    component: ProdFeatureF12Component,
  },
];

registerProdFeatureRoutes(R39_F12_ROUTES);
