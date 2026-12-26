import { Routes } from '@angular/router';
import { ProdFeatureF52Component } from './r39-f52.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F52_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f52',
    component: ProdFeatureF52Component,
  },
];

registerProdFeatureRoutes(R39_F52_ROUTES);
