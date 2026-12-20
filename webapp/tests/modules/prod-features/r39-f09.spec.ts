import { ProdFeatureF09Component } from '../../../src/ts/modules/prod-features/r39-f09/r39-f09.component';
import { R39_F09_ROUTES } from '../../../src/ts/modules/prod-features/r39-f09/r39-f09.routes';

describe('ProdFeatureF09Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF09Component();
    expect(comp.featureId).toEqual('R39-F09');
    expect(comp.endpoint).toEqual('/api/v2/prod/rebac-isolation');
    expect(R39_F09_ROUTES[0].path).toEqual('prod/features/r39-f09');
  });
});
