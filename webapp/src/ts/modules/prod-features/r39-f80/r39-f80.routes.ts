import { Routes } from '@angular/router';
import { ProdFeatureF80Component } from './r39-f80.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F80_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f80',
    component: ProdFeatureF80Component,
  },
];

registerProdFeatureRoutes(R39_F80_ROUTES);
