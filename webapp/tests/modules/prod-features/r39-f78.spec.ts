import { ProdFeatureF78Component } from '../../../src/ts/modules/prod-features/r39-f78/r39-f78.component';
import { R39_F78_ROUTES } from '../../../src/ts/modules/prod-features/r39-f78/r39-f78.routes';

describe('ProdFeatureF78Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF78Component();
    expect(comp.featureId).toEqual('R39-F78');
    expect(comp.endpoint).toEqual('/api/v2/prod/chronic-care-titration');
    expect(R39_F78_ROUTES[0].path).toEqual('prod/features/r39-f78');
  });
});
