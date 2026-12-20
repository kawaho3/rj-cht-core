import { Routes } from '@angular/router';
import { ProdFeatureF34Component } from './r39-f34.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F34_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f34',
    component: ProdFeatureF34Component,
  },
];

registerProdFeatureRoutes(R39_F34_ROUTES);
