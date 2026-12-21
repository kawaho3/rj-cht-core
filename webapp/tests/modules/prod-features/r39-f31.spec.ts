import { ProdFeatureF31Component } from '../../../src/ts/modules/prod-features/r39-f31/r39-f31.component';
import { R39_F31_ROUTES } from '../../../src/ts/modules/prod-features/r39-f31/r39-f31.routes';

describe('ProdFeatureF31Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF31Component();
    expect(comp.featureId).toEqual('R39-F31');
    expect(comp.endpoint).toEqual('/api/v2/prod/sovereign-bundle');
    expect(R39_F31_ROUTES[0].path).toEqual('prod/features/r39-f31');
  });
});
