import { Routes } from '@angular/router';
import { ProdFeatureF63Component } from './r39-f63.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F63_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f63',
    component: ProdFeatureF63Component,
  },
];

registerProdFeatureRoutes(R39_F63_ROUTES);
