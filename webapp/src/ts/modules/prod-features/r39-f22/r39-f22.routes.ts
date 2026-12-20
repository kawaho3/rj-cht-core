import { Routes } from '@angular/router';
import { ProdFeatureF22Component } from './r39-f22.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F22_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f22',
    component: ProdFeatureF22Component,
  },
];

registerProdFeatureRoutes(R39_F22_ROUTES);
