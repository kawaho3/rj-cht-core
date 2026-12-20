import { ProdFeatureF18Component } from '../../../src/ts/modules/prod-features/r39-f18/r39-f18.component';
import { R39_F18_ROUTES } from '../../../src/ts/modules/prod-features/r39-f18/r39-f18.routes';

describe('ProdFeatureF18Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF18Component();
    expect(comp.featureId).toEqual('R39-F18');
    expect(comp.endpoint).toEqual('/api/v2/prod/e2ee-vault');
    expect(R39_F18_ROUTES[0].path).toEqual('prod/features/r39-f18');
  });
});
