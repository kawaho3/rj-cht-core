import { ProdFeatureF12Component } from '../../../src/ts/modules/prod-features/r39-f12/r39-f12.component';
import { R39_F12_ROUTES } from '../../../src/ts/modules/prod-features/r39-f12/r39-f12.routes';

describe('ProdFeatureF12Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF12Component();
    expect(comp.featureId).toEqual('R39-F12');
    expect(comp.endpoint).toEqual('/api/v2/prod/mcp-gateway');
    expect(R39_F12_ROUTES[0].path).toEqual('prod/features/r39-f12');
  });
});
