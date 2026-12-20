import { ProdFeatureF53Component } from '../../../src/ts/modules/prod-features/r39-f53/r39-f53.component';
import { R39_F53_ROUTES } from '../../../src/ts/modules/prod-features/r39-f53/r39-f53.routes';

describe('ProdFeatureF53Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF53Component();
    expect(comp.featureId).toEqual('R39-F53');
    expect(comp.endpoint).toEqual('/api/v2/prod/clinical-conflict-merge');
    expect(R39_F53_ROUTES[0].path).toEqual('prod/features/r39-f53');
  });
});
