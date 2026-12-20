import { Routes } from '@angular/router';
import { ProdFeatureF54Component } from './r39-f54.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F54_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f54',
    component: ProdFeatureF54Component,
  },
];

registerProdFeatureRoutes(R39_F54_ROUTES);
