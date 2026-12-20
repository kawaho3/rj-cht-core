import { ProdFeatureF03Component } from '../../../src/ts/modules/prod-features/r39-f03/r39-f03.component';
import { R39_F03_ROUTES } from '../../../src/ts/modules/prod-features/r39-f03/r39-f03.routes';

describe('ProdFeatureF03Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF03Component();
    expect(comp.featureId).toEqual('R39-F03');
    expect(comp.endpoint).toEqual('/api/v2/prod/fhir-dhis2-bridge');
    expect(R39_F03_ROUTES[0].path).toEqual('prod/features/r39-f03');
  });
});
