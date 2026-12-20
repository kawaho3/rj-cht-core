import { ProdFeatureF16Component } from '../../../src/ts/modules/prod-features/r39-f16/r39-f16.component';
import { R39_F16_ROUTES } from '../../../src/ts/modules/prod-features/r39-f16/r39-f16.routes';

describe('ProdFeatureF16Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF16Component();
    expect(comp.featureId).toEqual('R39-F16');
    expect(comp.endpoint).toEqual('/api/v2/prod/sdk-api-key-grants');
    expect(R39_F16_ROUTES[0].path).toEqual('prod/features/r39-f16');
  });
});
