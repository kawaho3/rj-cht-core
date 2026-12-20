import { Routes } from '@angular/router';
import { ProdFeatureF49Component } from './r39-f49.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F49_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f49',
    component: ProdFeatureF49Component,
  },
];

registerProdFeatureRoutes(R39_F49_ROUTES);
