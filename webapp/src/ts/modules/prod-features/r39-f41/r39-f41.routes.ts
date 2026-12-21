import { Routes } from '@angular/router';
import { ProdFeatureF41Component } from './r39-f41.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F41_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f41',
    component: ProdFeatureF41Component,
  },
];

registerProdFeatureRoutes(R39_F41_ROUTES);
