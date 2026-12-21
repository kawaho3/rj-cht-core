import { Routes } from '@angular/router';
import { ProdFeatureF24Component } from './r39-f24.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F24_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f24',
    component: ProdFeatureF24Component,
  },
];

registerProdFeatureRoutes(R39_F24_ROUTES);
