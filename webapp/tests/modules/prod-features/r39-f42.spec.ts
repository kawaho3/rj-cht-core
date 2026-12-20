import { ProdFeatureF42Component } from '../../../src/ts/modules/prod-features/r39-f42/r39-f42.component';
import { R39_F42_ROUTES } from '../../../src/ts/modules/prod-features/r39-f42/r39-f42.routes';

describe('ProdFeatureF42Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF42Component();
    expect(comp.featureId).toEqual('R39-F42');
    expect(comp.endpoint).toEqual('/api/v2/prod/zstd-delta-replication');
    expect(R39_F42_ROUTES[0].path).toEqual('prod/features/r39-f42');
  });
});
