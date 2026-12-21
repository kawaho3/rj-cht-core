import { ProdFeatureF25Component } from '../../../src/ts/modules/prod-features/r39-f25/r39-f25.component';
import { R39_F25_ROUTES } from '../../../src/ts/modules/prod-features/r39-f25/r39-f25.routes';

describe('ProdFeatureF25Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF25Component();
    expect(comp.featureId).toEqual('R39-F25');
    expect(comp.endpoint).toEqual('/api/v2/prod/feature-flags');
    expect(R39_F25_ROUTES[0].path).toEqual('prod/features/r39-f25');
  });
});
