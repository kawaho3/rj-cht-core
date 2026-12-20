import { ProdFeatureF38Component } from '../../../src/ts/modules/prod-features/r39-f38/r39-f38.component';
import { R39_F38_ROUTES } from '../../../src/ts/modules/prod-features/r39-f38/r39-f38.routes';

describe('ProdFeatureF38Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF38Component();
    expect(comp.featureId).toEqual('R39-F38');
    expect(comp.endpoint).toEqual('/api/v2/prod/standalone-web-app');
    expect(R39_F38_ROUTES[0].path).toEqual('prod/features/r39-f38');
  });
});
