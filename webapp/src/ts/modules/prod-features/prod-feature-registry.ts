import { Routes } from '@angular/router';

export interface ProdFeatureDescriptor {
  featureId: string;
  slug: string;
  title: string;
  routePath: string;
  apiPath: string;
}

export const PROD_FEATURE_ROUTES: Routes = [];

export function registerProdFeatureRoutes(routes: Routes): void {
  PROD_FEATURE_ROUTES.push(...routes);
}
