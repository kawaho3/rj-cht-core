import { ProdFeatureF68Component } from '../../../src/ts/modules/prod-features/r39-f68/r39-f68.component';
import { R39_F68_ROUTES } from '../../../src/ts/modules/prod-features/r39-f68/r39-f68.routes';

describe('ProdFeatureF68Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF68Component();
    expect(comp.featureId).toEqual('R39-F68');
    expect(comp.endpoint).toEqual('/api/v2/prod/chw-stipend-ledger');
    expect(R39_F68_ROUTES[0].path).toEqual('prod/features/r39-f68');
  });
});
