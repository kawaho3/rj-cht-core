import { ProdFeatureF48Component } from '../../../src/ts/modules/prod-features/r39-f48/r39-f48.component';
import { R39_F48_ROUTES } from '../../../src/ts/modules/prod-features/r39-f48/r39-f48.routes';

describe('ProdFeatureF48Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF48Component();
    expect(comp.featureId).toEqual('R39-F48');
    expect(comp.endpoint).toEqual('/api/v2/prod/maternal-audio-care');
    expect(R39_F48_ROUTES[0].path).toEqual('prod/features/r39-f48');
  });
});
