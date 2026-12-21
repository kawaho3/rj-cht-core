import { ProdFeatureF47Component } from '../../../src/ts/modules/prod-features/r39-f47/r39-f47.component';
import { R39_F47_ROUTES } from '../../../src/ts/modules/prod-features/r39-f47/r39-f47.routes';

describe('ProdFeatureF47Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF47Component();
    expect(comp.featureId).toEqual('R39-F47');
    expect(comp.endpoint).toEqual('/api/v2/prod/smart-fhir-dhis2-bridge');
    expect(R39_F47_ROUTES[0].path).toEqual('prod/features/r39-f47');
  });
});
