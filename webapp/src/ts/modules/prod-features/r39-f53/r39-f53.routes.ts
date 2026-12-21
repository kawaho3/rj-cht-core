import { Routes } from '@angular/router';
import { ProdFeatureF53Component } from './r39-f53.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F53_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f53',
    component: ProdFeatureF53Component,
  },
];

registerProdFeatureRoutes(R39_F53_ROUTES);
