import { ProdFeatureF67Component } from '../../../src/ts/modules/prod-features/r39-f67/r39-f67.component';
import { R39_F67_ROUTES } from '../../../src/ts/modules/prod-features/r39-f67/r39-f67.routes';

describe('ProdFeatureF67Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF67Component();
    expect(comp.featureId).toEqual('R39-F67');
    expect(comp.endpoint).toEqual('/api/v2/prod/epidemic-early-warning');
    expect(R39_F67_ROUTES[0].path).toEqual('prod/features/r39-f67');
  });
});
