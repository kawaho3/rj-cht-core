import { ProdFeatureF58Component } from '../../../src/ts/modules/prod-features/r39-f58/r39-f58.component';
import { R39_F58_ROUTES } from '../../../src/ts/modules/prod-features/r39-f58/r39-f58.routes';

describe('ProdFeatureF58Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF58Component();
    expect(comp.featureId).toEqual('R39-F58');
    expect(comp.endpoint).toEqual('/api/v2/prod/sentinel-workflow-designer');
    expect(R39_F58_ROUTES[0].path).toEqual('prod/features/r39-f58');
  });
});
