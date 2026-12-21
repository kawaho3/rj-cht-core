import { ProdFeatureF64Component } from '../../../src/ts/modules/prod-features/r39-f64/r39-f64.component';
import { R39_F64_ROUTES } from '../../../src/ts/modules/prod-features/r39-f64/r39-f64.routes';

describe('ProdFeatureF64Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF64Component();
    expect(comp.featureId).toEqual('R39-F64');
    expect(comp.endpoint).toEqual('/api/v2/prod/digital-informed-consent');
    expect(R39_F64_ROUTES[0].path).toEqual('prod/features/r39-f64');
  });
});
