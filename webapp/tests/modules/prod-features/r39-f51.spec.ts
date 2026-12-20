import { ProdFeatureF51Component } from '../../../src/ts/modules/prod-features/r39-f51/r39-f51.component';
import { R39_F51_ROUTES } from '../../../src/ts/modules/prod-features/r39-f51/r39-f51.routes';

describe('ProdFeatureF51Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF51Component();
    expect(comp.featureId).toEqual('R39-F51');
    expect(comp.endpoint).toEqual('/api/v2/prod/paper-card-ocr-intake');
    expect(R39_F51_ROUTES[0].path).toEqual('prod/features/r39-f51');
  });
});
