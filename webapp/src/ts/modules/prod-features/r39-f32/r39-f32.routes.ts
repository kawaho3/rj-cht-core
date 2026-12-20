import { Routes } from '@angular/router';
import { ProdFeatureF32Component } from './r39-f32.component';
import { registerProdFeatureRoutes } from '../prod-feature-registry';

export const R39_F32_ROUTES: Routes = [
  {
    path: 'prod/features/r39-f32',
    component: ProdFeatureF32Component,
  },
];

registerProdFeatureRoutes(R39_F32_ROUTES);
