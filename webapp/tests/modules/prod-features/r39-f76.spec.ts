import { ProdFeatureF76Component } from '../../../src/ts/modules/prod-features/r39-f76/r39-f76.component';
import { R39_F76_ROUTES } from '../../../src/ts/modules/prod-features/r39-f76/r39-f76.routes';

describe('ProdFeatureF76Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF76Component();
    expect(comp.featureId).toEqual('R39-F76');
    expect(comp.endpoint).toEqual('/api/v2/prod/tinyml-muac-triage');
    expect(R39_F76_ROUTES[0].path).toEqual('prod/features/r39-f76');
  });
});
