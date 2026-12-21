import { Routes } from '@angular/router';
import { ProdFeatureF64Component } from './r39-f64.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F64_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f64',
    component: ProdFeatureF64Component,
  },
];

registerProdFeatureRoutes(R39_F64_ROUTES);
