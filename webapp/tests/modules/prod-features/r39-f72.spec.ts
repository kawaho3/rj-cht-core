import { ProdFeatureF72Component } from '../../../src/ts/modules/prod-features/r39-f72/r39-f72.component';
import { R39_F72_ROUTES } from '../../../src/ts/modules/prod-features/r39-f72/r39-f72.routes';

describe('ProdFeatureF72Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF72Component();
    expect(comp.featureId).toEqual('R39-F72');
    expect(comp.endpoint).toEqual('/api/v2/prod/disaster-mass-broadcast');
    expect(R39_F72_ROUTES[0].path).toEqual('prod/features/r39-f72');
  });
});
