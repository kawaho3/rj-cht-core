import { ProdFeatureF79Component } from '../../../src/ts/modules/prod-features/r39-f79/r39-f79.component';
import { R39_F79_ROUTES } from '../../../src/ts/modules/prod-features/r39-f79/r39-f79.routes';

describe('ProdFeatureF79Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF79Component();
    expect(comp.featureId).toEqual('R39-F79');
    expect(comp.endpoint).toEqual('/api/v2/prod/open-weight-ai-audit');
    expect(R39_F79_ROUTES[0].path).toEqual('prod/features/r39-f79');
  });
});
