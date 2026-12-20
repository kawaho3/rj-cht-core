import { Routes } from '@angular/router';
import { ProdFeatureF08Component } from './r39-f08.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F08_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f08',
    component: ProdFeatureF08Component,
  },
];

registerProdFeatureRoutes(R39_F08_ROUTES);
