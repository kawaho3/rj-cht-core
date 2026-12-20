import { ProdFeatureF17Component } from '../../../src/ts/modules/prod-features/r39-f17/r39-f17.component';
import { R39_F17_ROUTES } from '../../../src/ts/modules/prod-features/r39-f17/r39-f17.routes';

describe('ProdFeatureF17Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF17Component();
    expect(comp.featureId).toEqual('R39-F17');
    expect(comp.endpoint).toEqual('/api/v2/prod/storage-partitions');
    expect(R39_F17_ROUTES[0].path).toEqual('prod/features/r39-f17');
  });
});
