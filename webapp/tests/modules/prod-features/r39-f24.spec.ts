import { ProdFeatureF24Component } from '../../../src/ts/modules/prod-features/r39-f24/r39-f24.component';
import { R39_F24_ROUTES } from '../../../src/ts/modules/prod-features/r39-f24/r39-f24.routes';

describe('ProdFeatureF24Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF24Component();
    expect(comp.featureId).toEqual('R39-F24');
    expect(comp.endpoint).toEqual('/api/v2/prod/pdf-export');
    expect(R39_F24_ROUTES[0].path).toEqual('prod/features/r39-f24');
  });
});
