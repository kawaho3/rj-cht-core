import { Routes } from '@angular/router';
import { ProdFeatureF05Component } from './r39-f05.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F05_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f05',
    component: ProdFeatureF05Component,
  },
];

registerProdFeatureRoutes(R39_F05_ROUTES);
