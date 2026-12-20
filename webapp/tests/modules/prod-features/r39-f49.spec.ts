import { ProdFeatureF49Component } from '../../../src/ts/modules/prod-features/r39-f49/r39-f49.component';
import { R39_F49_ROUTES } from '../../../src/ts/modules/prod-features/r39-f49/r39-f49.routes';

describe('ProdFeatureF49Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF49Component();
    expect(comp.featureId).toEqual('R39-F49');
    expect(comp.endpoint).toEqual('/api/v2/prod/p2p-mesh-sync');
    expect(R39_F49_ROUTES[0].path).toEqual('prod/features/r39-f49');
  });
});
