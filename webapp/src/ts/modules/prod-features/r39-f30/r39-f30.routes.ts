import { Routes } from '@angular/router';
import { ProdFeatureF30Component } from './r39-f30.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F30_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f30',
    component: ProdFeatureF30Component,
  },
];

registerProdFeatureRoutes(R39_F30_ROUTES);
