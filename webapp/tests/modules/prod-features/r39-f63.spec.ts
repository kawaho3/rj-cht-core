import { ProdFeatureF63Component } from '../../../src/ts/modules/prod-features/r39-f63/r39-f63.component';
import { R39_F63_ROUTES } from '../../../src/ts/modules/prod-features/r39-f63/r39-f63.routes';

describe('ProdFeatureF63Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF63Component();
    expect(comp.featureId).toEqual('R39-F63');
    expect(comp.endpoint).toEqual('/api/v2/prod/chw-credential-wallet');
    expect(R39_F63_ROUTES[0].path).toEqual('prod/features/r39-f63');
  });
});
