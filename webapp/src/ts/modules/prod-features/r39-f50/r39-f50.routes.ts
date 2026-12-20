import { Routes } from '@angular/router';
import { ProdFeatureF50Component } from './r39-f50.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F50_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f50',
    component: ProdFeatureF50Component,
  },
];

registerProdFeatureRoutes(R39_F50_ROUTES);
