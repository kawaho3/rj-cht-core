import { ProdFeatureF05Component } from '../../../src/ts/modules/prod-features/r39-f05/r39-f05.component';
import { R39_F05_ROUTES } from '../../../src/ts/modules/prod-features/r39-f05/r39-f05.routes';

describe('ProdFeatureF05Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF05Component();
    expect(comp.featureId).toEqual('R39-F05');
    expect(comp.endpoint).toEqual('/api/v2/prod/maternal-pediatric-alerts');
    expect(R39_F05_ROUTES[0].path).toEqual('prod/features/r39-f05');
  });
});
