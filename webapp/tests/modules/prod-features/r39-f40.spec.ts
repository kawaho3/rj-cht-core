import { ProdFeatureF40Component } from '../../../src/ts/modules/prod-features/r39-f40/r39-f40.component';
import { R39_F40_ROUTES } from '../../../src/ts/modules/prod-features/r39-f40/r39-f40.routes';

describe('ProdFeatureF40Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF40Component();
    expect(comp.featureId).toEqual('R39-F40');
    expect(comp.endpoint).toEqual('/api/v2/prod/platform-integration');
    expect(R39_F40_ROUTES[0].path).toEqual('prod/features/r39-f40');
  });
});
