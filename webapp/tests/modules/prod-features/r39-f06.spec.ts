import { ProdFeatureF06Component } from '../../../src/ts/modules/prod-features/r39-f06/r39-f06.component';
import { R39_F06_ROUTES } from '../../../src/ts/modules/prod-features/r39-f06/r39-f06.routes';

describe('ProdFeatureF06Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF06Component();
    expect(comp.featureId).toEqual('R39-F06');
    expect(comp.endpoint).toEqual('/api/v2/prod/ocr-digitizer');
    expect(R39_F06_ROUTES[0].path).toEqual('prod/features/r39-f06');
  });
});
