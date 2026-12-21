import { Routes } from '@angular/router';
import { ProdFeatureF07Component } from './r39-f07.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F07_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f07',
    component: ProdFeatureF07Component,
  },
];

registerProdFeatureRoutes(R39_F07_ROUTES);
