import { ProdFeatureF59Component } from '../../../src/ts/modules/prod-features/r39-f59/r39-f59.component';
import { R39_F59_ROUTES } from '../../../src/ts/modules/prod-features/r39-f59/r39-f59.routes';

describe('ProdFeatureF59Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF59Component();
    expect(comp.featureId).toEqual('R39-F59');
    expect(comp.endpoint).toEqual('/api/v2/prod/rich-care-flows');
    expect(R39_F59_ROUTES[0].path).toEqual('prod/features/r39-f59');
  });
});
