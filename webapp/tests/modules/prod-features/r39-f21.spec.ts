import { ProdFeatureF21Component } from '../../../src/ts/modules/prod-features/r39-f21/r39-f21.component';
import { R39_F21_ROUTES } from '../../../src/ts/modules/prod-features/r39-f21/r39-f21.routes';

describe('ProdFeatureF21Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF21Component();
    expect(comp.featureId).toEqual('R39-F21');
    expect(comp.endpoint).toEqual('/api/v2/prod/edge-cache-perf');
    expect(R39_F21_ROUTES[0].path).toEqual('prod/features/r39-f21');
  });
});
