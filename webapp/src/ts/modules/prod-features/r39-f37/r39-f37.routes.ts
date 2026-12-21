import { Routes } from '@angular/router';
import { ProdFeatureF37Component } from './r39-f37.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F37_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f37',
    component: ProdFeatureF37Component,
  },
];

registerProdFeatureRoutes(R39_F37_ROUTES);
