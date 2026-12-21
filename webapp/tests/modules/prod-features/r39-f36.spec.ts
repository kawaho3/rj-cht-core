import { ProdFeatureF36Component } from '../../../src/ts/modules/prod-features/r39-f36/r39-f36.component';
import { R39_F36_ROUTES } from '../../../src/ts/modules/prod-features/r39-f36/r39-f36.routes';

describe('ProdFeatureF36Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF36Component();
    expect(comp.featureId).toEqual('R39-F36');
    expect(comp.endpoint).toEqual('/api/v2/prod/geo-replication');
    expect(R39_F36_ROUTES[0].path).toEqual('prod/features/r39-f36');
  });
});
