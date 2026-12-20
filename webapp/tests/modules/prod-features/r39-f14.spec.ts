import { ProdFeatureF14Component } from '../../../src/ts/modules/prod-features/r39-f14/r39-f14.component';
import { R39_F14_ROUTES } from '../../../src/ts/modules/prod-features/r39-f14/r39-f14.routes';

describe('ProdFeatureF14Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF14Component();
    expect(comp.featureId).toEqual('R39-F14');
    expect(comp.endpoint).toEqual('/api/v2/prod/hybrid-search');
    expect(R39_F14_ROUTES[0].path).toEqual('prod/features/r39-f14');
  });
});
