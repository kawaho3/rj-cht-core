import { Routes } from '@angular/router';
import { ProdFeatureF59Component } from './r39-f59.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F59_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f59',
    component: ProdFeatureF59Component,
  },
];

registerProdFeatureRoutes(R39_F59_ROUTES);
