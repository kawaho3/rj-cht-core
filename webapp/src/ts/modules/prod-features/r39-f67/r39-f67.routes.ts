import { Routes } from '@angular/router';
import { ProdFeatureF67Component } from './r39-f67.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F67_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f67',
    component: ProdFeatureF67Component,
  },
];

registerProdFeatureRoutes(R39_F67_ROUTES);
