import { ProdFeatureF37Component } from '../../../src/ts/modules/prod-features/r39-f37/r39-f37.component';
import { R39_F37_ROUTES } from '../../../src/ts/modules/prod-features/r39-f37/r39-f37.routes';

describe('ProdFeatureF37Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF37Component();
    expect(comp.featureId).toEqual('R39-F37');
    expect(comp.endpoint).toEqual('/api/v2/prod/federated-marketplace');
    expect(R39_F37_ROUTES[0].path).toEqual('prod/features/r39-f37');
  });
});
