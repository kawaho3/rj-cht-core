import { Routes } from '@angular/router';
import { ProdFeatureF43Component } from './r39-f43.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F43_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f43',
    component: ProdFeatureF43Component,
  },
];

registerProdFeatureRoutes(R39_F43_ROUTES);
