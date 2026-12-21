import { Routes } from '@angular/router';
import { ProdFeatureF36Component } from './r39-f36.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F36_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f36',
    component: ProdFeatureF36Component,
  },
];

registerProdFeatureRoutes(R39_F36_ROUTES);
