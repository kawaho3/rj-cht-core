import { Routes } from '@angular/router';
import { ProdFeatureF26Component } from './r39-f26.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F26_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f26',
    component: ProdFeatureF26Component,
  },
];

registerProdFeatureRoutes(R39_F26_ROUTES);
