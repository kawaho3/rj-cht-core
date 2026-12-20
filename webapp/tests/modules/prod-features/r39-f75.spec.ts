import { ProdFeatureF75Component } from '../../../src/ts/modules/prod-features/r39-f75/r39-f75.component';
import { R39_F75_ROUTES } from '../../../src/ts/modules/prod-features/r39-f75/r39-f75.routes';

describe('ProdFeatureF75Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF75Component();
    expect(comp.featureId).toEqual('R39-F75');
    expect(comp.endpoint).toEqual('/api/v2/prod/field-ops-observability');
    expect(R39_F75_ROUTES[0].path).toEqual('prod/features/r39-f75');
  });
});
