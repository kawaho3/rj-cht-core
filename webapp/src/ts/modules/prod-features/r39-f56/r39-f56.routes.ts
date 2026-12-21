import { Routes } from '@angular/router';
import { ProdFeatureF56Component } from './r39-f56.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F56_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f56',
    component: ProdFeatureF56Component,
  },
];

registerProdFeatureRoutes(R39_F56_ROUTES);
