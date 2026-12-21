import { ProdFeatureF61Component } from '../../../src/ts/modules/prod-features/r39-f61/r39-f61.component';
import { R39_F61_ROUTES } from '../../../src/ts/modules/prod-features/r39-f61/r39-f61.routes';

describe('ProdFeatureF61Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF61Component();
    expect(comp.featureId).toEqual('R39-F61');
    expect(comp.endpoint).toEqual('/api/v2/prod/offline-catchment-routing');
    expect(R39_F61_ROUTES[0].path).toEqual('prod/features/r39-f61');
  });
});
