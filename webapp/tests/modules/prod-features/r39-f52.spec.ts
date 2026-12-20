import { ProdFeatureF52Component } from '../../../src/ts/modules/prod-features/r39-f52/r39-f52.component';
import { R39_F52_ROUTES } from '../../../src/ts/modules/prod-features/r39-f52/r39-f52.routes';

describe('ProdFeatureF52Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF52Component();
    expect(comp.featureId).toEqual('R39-F52');
    expect(comp.endpoint).toEqual('/api/v2/prod/clinical-rebac-breakglass');
    expect(R39_F52_ROUTES[0].path).toEqual('prod/features/r39-f52');
  });
});
