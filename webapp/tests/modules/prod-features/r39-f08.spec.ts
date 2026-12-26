import { ProdFeatureF08Component } from '../../../src/ts/modules/prod-features/r39-f08/r39-f08.component';
import { R39_F08_ROUTES } from '../../../src/ts/modules/prod-features/r39-f08/r39-f08.routes';

describe('ProdFeatureF08Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF08Component();
    expect(comp.featureId).toEqual('R39-F08');
    expect(comp.endpoint).toEqual('/api/v2/prod/delta-replication-v2');
    expect(R39_F08_ROUTES[0].path).toEqual('prod/features/r39-f08');
  });
});
