import { ProdFeatureF02Component } from '../../../src/ts/modules/prod-features/r39-f02/r39-f02.component';
import { R39_F02_ROUTES } from '../../../src/ts/modules/prod-features/r39-f02/r39-f02.routes';

describe('ProdFeatureF02Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF02Component();
    expect(comp.featureId).toEqual('R39-F02');
    expect(comp.endpoint).toEqual('/api/v2/prod/dedicated-phi-zone');
    expect(R39_F02_ROUTES[0].path).toEqual('prod/features/r39-f02');
  });
});
