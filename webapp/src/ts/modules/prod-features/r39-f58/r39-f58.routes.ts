import { Routes } from '@angular/router';
import { ProdFeatureF58Component } from './r39-f58.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F58_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f58',
    component: ProdFeatureF58Component,
  },
];

registerProdFeatureRoutes(R39_F58_ROUTES);
