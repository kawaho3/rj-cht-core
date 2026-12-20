import { Routes } from '@angular/router';
import { ProdFeatureF04Component } from './r39-f04.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F04_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f04',
    component: ProdFeatureF04Component,
  },
];

registerProdFeatureRoutes(R39_F04_ROUTES);
