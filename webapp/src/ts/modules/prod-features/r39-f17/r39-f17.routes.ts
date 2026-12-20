import { Routes } from '@angular/router';
import { ProdFeatureF17Component } from './r39-f17.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F17_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f17',
    component: ProdFeatureF17Component,
  },
];

registerProdFeatureRoutes(R39_F17_ROUTES);
