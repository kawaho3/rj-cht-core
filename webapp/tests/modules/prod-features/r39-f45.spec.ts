import { ProdFeatureF45Component } from '../../../src/ts/modules/prod-features/r39-f45/r39-f45.component';
import { R39_F45_ROUTES } from '../../../src/ts/modules/prod-features/r39-f45/r39-f45.routes';

describe('ProdFeatureF45Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF45Component();
    expect(comp.featureId).toEqual('R39-F45');
    expect(comp.endpoint).toEqual('/api/v2/prod/voice-xform-dialect-intake');
    expect(R39_F45_ROUTES[0].path).toEqual('prod/features/r39-f45');
  });
});
