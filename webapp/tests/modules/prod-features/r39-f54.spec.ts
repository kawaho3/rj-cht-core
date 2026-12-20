import { ProdFeatureF54Component } from '../../../src/ts/modules/prod-features/r39-f54/r39-f54.component';
import { R39_F54_ROUTES } from '../../../src/ts/modules/prod-features/r39-f54/r39-f54.routes';

describe('ProdFeatureF54Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF54Component();
    expect(comp.featureId).toEqual('R39-F54');
    expect(comp.endpoint).toEqual('/api/v2/prod/ble-vitals-capture');
    expect(R39_F54_ROUTES[0].path).toEqual('prod/features/r39-f54');
  });
});
