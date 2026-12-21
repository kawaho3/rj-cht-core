import { Routes } from '@angular/router';
import { ProdFeatureF79Component } from './r39-f79.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F79_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f79',
    component: ProdFeatureF79Component,
  },
];

registerProdFeatureRoutes(R39_F79_ROUTES);
