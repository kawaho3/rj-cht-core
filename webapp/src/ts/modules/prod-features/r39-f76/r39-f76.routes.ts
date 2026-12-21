import { Routes } from '@angular/router';
import { ProdFeatureF76Component } from './r39-f76.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F76_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f76',
    component: ProdFeatureF76Component,
  },
];

registerProdFeatureRoutes(R39_F76_ROUTES);
