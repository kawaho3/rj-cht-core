import { Routes } from '@angular/router';
import { ProdFeatureF66Component } from './r39-f66.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F66_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f66',
    component: ProdFeatureF66Component,
  },
];

registerProdFeatureRoutes(R39_F66_ROUTES);
