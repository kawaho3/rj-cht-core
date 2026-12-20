import { ProdFeatureF73Component } from '../../../src/ts/modules/prod-features/r39-f73/r39-f73.component';
import { R39_F73_ROUTES } from '../../../src/ts/modules/prod-features/r39-f73/r39-f73.routes';

describe('ProdFeatureF73Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF73Component();
    expect(comp.featureId).toEqual('R39-F73');
    expect(comp.endpoint).toEqual('/api/v2/prod/lab-result-ingest');
    expect(R39_F73_ROUTES[0].path).toEqual('prod/features/r39-f73');
  });
});
