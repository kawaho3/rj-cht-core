import { Routes } from '@angular/router';
import { ProdFeatureF16Component } from './r39-f16.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F16_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f16',
    component: ProdFeatureF16Component,
  },
];

registerProdFeatureRoutes(R39_F16_ROUTES);
