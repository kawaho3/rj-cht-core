import { ProdFeatureF22Component } from '../../../src/ts/modules/prod-features/r39-f22/r39-f22.component';
import { R39_F22_ROUTES } from '../../../src/ts/modules/prod-features/r39-f22/r39-f22.routes';

describe('ProdFeatureF22Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF22Component();
    expect(comp.featureId).toEqual('R39-F22');
    expect(comp.endpoint).toEqual('/api/v2/prod/crdt-collab');
    expect(R39_F22_ROUTES[0].path).toEqual('prod/features/r39-f22');
  });
});
