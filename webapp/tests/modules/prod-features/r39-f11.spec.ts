import { ProdFeatureF11Component } from '../../../src/ts/modules/prod-features/r39-f11/r39-f11.component';
import { R39_F11_ROUTES } from '../../../src/ts/modules/prod-features/r39-f11/r39-f11.routes';

describe('ProdFeatureF11Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF11Component();
    expect(comp.featureId).toEqual('R39-F11');
    expect(comp.endpoint).toEqual('/api/v2/prod/telemetry-slo');
    expect(R39_F11_ROUTES[0].path).toEqual('prod/features/r39-f11');
  });
});
