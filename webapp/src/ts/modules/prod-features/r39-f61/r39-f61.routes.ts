import { Routes } from '@angular/router';
import { ProdFeatureF61Component } from './r39-f61.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F61_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f61',
    component: ProdFeatureF61Component,
  },
];

registerProdFeatureRoutes(R39_F61_ROUTES);
