import { ProdFeatureF71Component } from '../../../src/ts/modules/prod-features/r39-f71/r39-f71.component';
import { R39_F71_ROUTES } from '../../../src/ts/modules/prod-features/r39-f71/r39-f71.routes';

describe('ProdFeatureF71Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF71Component();
    expect(comp.featureId).toEqual('R39-F71');
    expect(comp.endpoint).toEqual('/api/v2/prod/ministry-k8s-operator');
    expect(R39_F71_ROUTES[0].path).toEqual('prod/features/r39-f71');
  });
});
