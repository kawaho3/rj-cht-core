import { ProdFeatureF32Component } from '../../../src/ts/modules/prod-features/r39-f32/r39-f32.component';
import { R39_F32_ROUTES } from '../../../src/ts/modules/prod-features/r39-f32/r39-f32.routes';

describe('ProdFeatureF32Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF32Component();
    expect(comp.featureId).toEqual('R39-F32');
    expect(comp.endpoint).toEqual('/api/v2/prod/plugin-sandbox');
    expect(R39_F32_ROUTES[0].path).toEqual('prod/features/r39-f32');
  });
});
