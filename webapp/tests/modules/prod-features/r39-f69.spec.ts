import { ProdFeatureF69Component } from '../../../src/ts/modules/prod-features/r39-f69/r39-f69.component';
import { R39_F69_ROUTES } from '../../../src/ts/modules/prod-features/r39-f69/r39-f69.routes';

describe('ProdFeatureF69Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF69Component();
    expect(comp.featureId).toEqual('R39-F69');
    expect(comp.endpoint).toEqual('/api/v2/prod/cluster-rct-lab');
    expect(R39_F69_ROUTES[0].path).toEqual('prod/features/r39-f69');
  });
});
