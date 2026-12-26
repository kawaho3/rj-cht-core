import { ProdFeatureF34Component } from '../../../src/ts/modules/prod-features/r39-f34/r39-f34.component';
import { R39_F34_ROUTES } from '../../../src/ts/modules/prod-features/r39-f34/r39-f34.routes';

describe('ProdFeatureF34Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF34Component();
    expect(comp.featureId).toEqual('R39-F34');
    expect(comp.endpoint).toEqual('/api/v2/prod/pwa-sync-push');
    expect(R39_F34_ROUTES[0].path).toEqual('prod/features/r39-f34');
  });
});
