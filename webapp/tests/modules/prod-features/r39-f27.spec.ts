import { ProdFeatureF27Component } from '../../../src/ts/modules/prod-features/r39-f27/r39-f27.component';
import { R39_F27_ROUTES } from '../../../src/ts/modules/prod-features/r39-f27/r39-f27.routes';

describe('ProdFeatureF27Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF27Component();
    expect(comp.featureId).toEqual('R39-F27');
    expect(comp.endpoint).toEqual('/api/v2/prod/enterprise-sso-scim');
    expect(R39_F27_ROUTES[0].path).toEqual('prod/features/r39-f27');
  });
});
