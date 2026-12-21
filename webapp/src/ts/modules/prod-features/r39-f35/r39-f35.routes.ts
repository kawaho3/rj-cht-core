import { Routes } from '@angular/router';
import { ProdFeatureF35Component } from './r39-f35.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F35_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f35',
    component: ProdFeatureF35Component,
  },
];

registerProdFeatureRoutes(R39_F35_ROUTES);
