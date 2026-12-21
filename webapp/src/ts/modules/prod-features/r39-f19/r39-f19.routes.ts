import { Routes } from '@angular/router';
import { ProdFeatureF19Component } from './r39-f19.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F19_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f19',
    component: ProdFeatureF19Component,
  },
];

registerProdFeatureRoutes(R39_F19_ROUTES);
