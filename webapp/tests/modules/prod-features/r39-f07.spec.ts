import { ProdFeatureF07Component } from '../../../src/ts/modules/prod-features/r39-f07/r39-f07.component';
import { R39_F07_ROUTES } from '../../../src/ts/modules/prod-features/r39-f07/r39-f07.routes';

describe('ProdFeatureF07Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF07Component();
    expect(comp.featureId).toEqual('R39-F07');
    expect(comp.endpoint).toEqual('/api/v2/prod/patient-followup');
    expect(R39_F07_ROUTES[0].path).toEqual('prod/features/r39-f07');
  });
});
