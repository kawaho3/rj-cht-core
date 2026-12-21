import { ProdFeatureF43Component } from '../../../src/ts/modules/prod-features/r39-f43/r39-f43.component';
import { R39_F43_ROUTES } from '../../../src/ts/modules/prod-features/r39-f43/r39-f43.routes';

describe('ProdFeatureF43Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF43Component();
    expect(comp.featureId).toEqual('R39-F43');
    expect(comp.endpoint).toEqual('/api/v2/prod/angular-signals-modernization');
    expect(R39_F43_ROUTES[0].path).toEqual('prod/features/r39-f43');
  });
});
