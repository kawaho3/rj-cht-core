import { ProdFeatureF41Component } from '../../../src/ts/modules/prod-features/r39-f41/r39-f41.component';
import { R39_F41_ROUTES } from '../../../src/ts/modules/prod-features/r39-f41/r39-f41.routes';

describe('ProdFeatureF41Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF41Component();
    expect(comp.featureId).toEqual('R39-F41');
    expect(comp.endpoint).toEqual('/api/v2/prod/opfs-sqlite-engine');
    expect(R39_F41_ROUTES[0].path).toEqual('prod/features/r39-f41');
  });
});
