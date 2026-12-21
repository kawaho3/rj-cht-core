import { Routes } from '@angular/router';

export interface ProdFeatureDescriptor {
  featureId: string;
  slug: string;
  fields: Record<string, string>;
  required: string[];
  transitions: {from: string; to: string}[];
  canCreate: boolean;
  canDelete: boolean;
}

const loadComponent = () => import('./workspace.component').then(m => m.WorkspaceComponent);

export const PROD_FEATURE_ROUTES: Routes = [
  { path: 'prod/features', loadComponent },
  { path: 'prod/features/:featureId', loadComponent },
];
