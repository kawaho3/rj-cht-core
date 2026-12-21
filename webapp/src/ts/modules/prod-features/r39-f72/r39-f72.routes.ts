import { Routes } from '@angular/router';
import { ProdFeatureF72Component } from './r39-f72.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F72_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f72',
    component: ProdFeatureF72Component,
  },
];

registerProdFeatureRoutes(R39_F72_ROUTES);
