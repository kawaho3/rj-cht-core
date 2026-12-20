import { ProdFeatureF26Component } from '../../../src/ts/modules/prod-features/r39-f26/r39-f26.component';
import { R39_F26_ROUTES } from '../../../src/ts/modules/prod-features/r39-f26/r39-f26.routes';

describe('ProdFeatureF26Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF26Component();
    expect(comp.featureId).toEqual('R39-F26');
    expect(comp.endpoint).toEqual('/api/v2/prod/branded-email-edge');
    expect(R39_F26_ROUTES[0].path).toEqual('prod/features/r39-f26');
  });
});
