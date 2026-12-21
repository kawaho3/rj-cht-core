import { Routes } from '@angular/router';
import { ProdFeatureF60Component } from './r39-f60.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F60_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f60',
    component: ProdFeatureF60Component,
  },
];

registerProdFeatureRoutes(R39_F60_ROUTES);
