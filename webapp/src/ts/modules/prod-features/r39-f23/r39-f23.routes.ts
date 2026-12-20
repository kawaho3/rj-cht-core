import { Routes } from '@angular/router';
import { ProdFeatureF23Component } from './r39-f23.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F23_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f23',
    component: ProdFeatureF23Component,
  },
];

registerProdFeatureRoutes(R39_F23_ROUTES);
