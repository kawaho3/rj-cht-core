import { ProdFeatureF20Component } from '../../../src/ts/modules/prod-features/r39-f20/r39-f20.component';
import { R39_F20_ROUTES } from '../../../src/ts/modules/prod-features/r39-f20/r39-f20.routes';

describe('ProdFeatureF20Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF20Component();
    expect(comp.featureId).toEqual('R39-F20');
    expect(comp.endpoint).toEqual('/api/v2/prod/billing-entitlements');
    expect(R39_F20_ROUTES[0].path).toEqual('prod/features/r39-f20');
  });
});
