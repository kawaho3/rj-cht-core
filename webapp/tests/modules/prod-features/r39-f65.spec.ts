import { ProdFeatureF65Component } from '../../../src/ts/modules/prod-features/r39-f65/r39-f65.component';
import { R39_F65_ROUTES } from '../../../src/ts/modules/prod-features/r39-f65/r39-f65.routes';

describe('ProdFeatureF65Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF65Component();
    expect(comp.featureId).toEqual('R39-F65');
    expect(comp.endpoint).toEqual('/api/v2/prod/clinical-protocol-rag');
    expect(R39_F65_ROUTES[0].path).toEqual('prod/features/r39-f65');
  });
});
