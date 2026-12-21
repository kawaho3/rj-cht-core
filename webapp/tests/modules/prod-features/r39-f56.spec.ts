import { ProdFeatureF56Component } from '../../../src/ts/modules/prod-features/r39-f56/r39-f56.component';
import { R39_F56_ROUTES } from '../../../src/ts/modules/prod-features/r39-f56/r39-f56.routes';

describe('ProdFeatureF56Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF56Component();
    expect(comp.featureId).toEqual('R39-F56');
    expect(comp.endpoint).toEqual('/api/v2/prod/wellness-telemetry-ingest');
    expect(R39_F56_ROUTES[0].path).toEqual('prod/features/r39-f56');
  });
});
