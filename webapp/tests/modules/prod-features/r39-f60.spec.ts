import { ProdFeatureF60Component } from '../../../src/ts/modules/prod-features/r39-f60/r39-f60.component';
import { R39_F60_ROUTES } from '../../../src/ts/modules/prod-features/r39-f60/r39-f60.routes';

describe('ProdFeatureF60Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF60Component();
    expect(comp.featureId).toEqual('R39-F60');
    expect(comp.endpoint).toEqual('/api/v2/prod/patient-deduplicator');
    expect(R39_F60_ROUTES[0].path).toEqual('prod/features/r39-f60');
  });
});
