import { ProdFeatureF23Component } from '../../../src/ts/modules/prod-features/r39-f23/r39-f23.component';
import { R39_F23_ROUTES } from '../../../src/ts/modules/prod-features/r39-f23/r39-f23.routes';

describe('ProdFeatureF23Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF23Component();
    expect(comp.featureId).toEqual('R39-F23');
    expect(comp.endpoint).toEqual('/api/v2/prod/embedded-analytics');
    expect(R39_F23_ROUTES[0].path).toEqual('prod/features/r39-f23');
  });
});
