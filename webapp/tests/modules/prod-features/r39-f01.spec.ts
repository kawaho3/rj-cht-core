import { ProdFeatureF01Component } from '../../../src/ts/modules/prod-features/r39-f01/r39-f01.component';
import { R39_F01_ROUTES } from '../../../src/ts/modules/prod-features/r39-f01/r39-f01.routes';

describe('ProdFeatureF01Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF01Component();
    expect(comp.featureId).toEqual('R39-F01');
    expect(comp.endpoint).toEqual('/api/v2/prod/offline-field-sync');
    expect(R39_F01_ROUTES[0].path).toEqual('prod/features/r39-f01');
  });
});
