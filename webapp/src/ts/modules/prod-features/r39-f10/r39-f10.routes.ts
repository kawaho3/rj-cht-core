import { Routes } from '@angular/router';
import { ProdFeatureF10Component } from './r39-f10.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F10_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f10',
    component: ProdFeatureF10Component,
  },
];

registerProdFeatureRoutes(R39_F10_ROUTES);
