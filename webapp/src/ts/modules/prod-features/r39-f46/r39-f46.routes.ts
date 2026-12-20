import { Routes } from '@angular/router';
import { ProdFeatureF46Component } from './r39-f46.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F46_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f46',
    component: ProdFeatureF46Component,
  },
];

registerProdFeatureRoutes(R39_F46_ROUTES);
