import { ProdFeatureF39Component } from '../../../src/ts/modules/prod-features/r39-f39/r39-f39.component';
import { R39_F39_ROUTES } from '../../../src/ts/modules/prod-features/r39-f39/r39-f39.routes';

describe('ProdFeatureF39Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF39Component();
    expect(comp.featureId).toEqual('R39-F39');
    expect(comp.endpoint).toEqual('/api/v2/prod/standalone-desktop-app');
    expect(R39_F39_ROUTES[0].path).toEqual('prod/features/r39-f39');
  });
});
