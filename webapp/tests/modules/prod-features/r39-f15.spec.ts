import { ProdFeatureF15Component } from '../../../src/ts/modules/prod-features/r39-f15/r39-f15.component';
import { R39_F15_ROUTES } from '../../../src/ts/modules/prod-features/r39-f15/r39-f15.routes';

describe('ProdFeatureF15Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF15Component();
    expect(comp.featureId).toEqual('R39-F15');
    expect(comp.endpoint).toEqual('/api/v2/prod/ci-quality-snapshots');
    expect(R39_F15_ROUTES[0].path).toEqual('prod/features/r39-f15');
  });
});
