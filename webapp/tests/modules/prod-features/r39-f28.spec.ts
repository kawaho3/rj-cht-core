import { ProdFeatureF28Component } from '../../../src/ts/modules/prod-features/r39-f28/r39-f28.component';
import { R39_F28_ROUTES } from '../../../src/ts/modules/prod-features/r39-f28/r39-f28.routes';

describe('ProdFeatureF28Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF28Component();
    expect(comp.featureId).toEqual('R39-F28');
    expect(comp.endpoint).toEqual('/api/v2/prod/lightrag-graph');
    expect(R39_F28_ROUTES[0].path).toEqual('prod/features/r39-f28');
  });
});
