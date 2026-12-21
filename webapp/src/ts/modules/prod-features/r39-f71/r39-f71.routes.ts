import { Routes } from '@angular/router';
import { ProdFeatureF71Component } from './r39-f71.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F71_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f71',
    component: ProdFeatureF71Component,
  },
];

registerProdFeatureRoutes(R39_F71_ROUTES);
