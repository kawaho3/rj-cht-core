import { Routes } from '@angular/router';
import { ProdFeatureF11Component } from './r39-f11.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F11_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f11',
    component: ProdFeatureF11Component,
  },
];

registerProdFeatureRoutes(R39_F11_ROUTES);
