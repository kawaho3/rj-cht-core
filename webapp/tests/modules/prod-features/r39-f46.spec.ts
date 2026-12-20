import { ProdFeatureF46Component } from '../../../src/ts/modules/prod-features/r39-f46/r39-f46.component';
import { R39_F46_ROUTES } from '../../../src/ts/modules/prod-features/r39-f46/r39-f46.routes';

describe('ProdFeatureF46Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF46Component();
    expect(comp.featureId).toEqual('R39-F46');
    expect(comp.endpoint).toEqual('/api/v2/prod/clinical-triage-imci');
    expect(R39_F46_ROUTES[0].path).toEqual('prod/features/r39-f46');
  });
});
