import { ProdFeatureF57Component } from '../../../src/ts/modules/prod-features/r39-f57/r39-f57.component';
import { R39_F57_ROUTES } from '../../../src/ts/modules/prod-features/r39-f57/r39-f57.routes';

describe('ProdFeatureF57Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF57Component();
    expect(comp.featureId).toEqual('R39-F57');
    expect(comp.endpoint).toEqual('/api/v2/prod/population-health-bi');
    expect(R39_F57_ROUTES[0].path).toEqual('prod/features/r39-f57');
  });
});
