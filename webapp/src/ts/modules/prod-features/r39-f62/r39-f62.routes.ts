import { Routes } from '@angular/router';
import { ProdFeatureF62Component } from './r39-f62.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F62_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f62',
    component: ProdFeatureF62Component,
  },
];

registerProdFeatureRoutes(R39_F62_ROUTES);
