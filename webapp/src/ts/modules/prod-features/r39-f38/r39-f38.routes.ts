import { Routes } from '@angular/router';
import { ProdFeatureF38Component } from './r39-f38.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F38_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f38',
    component: ProdFeatureF38Component,
  },
];

registerProdFeatureRoutes(R39_F38_ROUTES);
