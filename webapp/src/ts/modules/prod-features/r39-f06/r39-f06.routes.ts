import { Routes } from '@angular/router';
import { ProdFeatureF06Component } from './r39-f06.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F06_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f06',
    component: ProdFeatureF06Component,
  },
];

registerProdFeatureRoutes(R39_F06_ROUTES);
