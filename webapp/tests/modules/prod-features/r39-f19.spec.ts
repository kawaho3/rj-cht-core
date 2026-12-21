import { ProdFeatureF19Component } from '../../../src/ts/modules/prod-features/r39-f19/r39-f19.component';
import { R39_F19_ROUTES } from '../../../src/ts/modules/prod-features/r39-f19/r39-f19.routes';

describe('ProdFeatureF19Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF19Component();
    expect(comp.featureId).toEqual('R39-F19');
    expect(comp.endpoint).toEqual('/api/v2/prod/onboarding-importer');
    expect(R39_F19_ROUTES[0].path).toEqual('prod/features/r39-f19');
  });
});
