import { Routes } from '@angular/router';
import { ProdFeatureF29Component } from './r39-f29.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F29_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f29',
    component: ProdFeatureF29Component,
  },
];

registerProdFeatureRoutes(R39_F29_ROUTES);
