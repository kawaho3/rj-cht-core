import { Routes } from '@angular/router';
import { ProdFeatureF70Component } from './r39-f70.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F70_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f70',
    component: ProdFeatureF70Component,
  },
];

registerProdFeatureRoutes(R39_F70_ROUTES);
