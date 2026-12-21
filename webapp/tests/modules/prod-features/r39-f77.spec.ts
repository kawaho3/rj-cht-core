import { ProdFeatureF77Component } from '../../../src/ts/modules/prod-features/r39-f77/r39-f77.component';
import { R39_F77_ROUTES } from '../../../src/ts/modules/prod-features/r39-f77/r39-f77.routes';

describe('ProdFeatureF77Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF77Component();
    expect(comp.featureId).toEqual('R39-F77');
    expect(comp.endpoint).toEqual('/api/v2/prod/open-fhir-mcp-api');
    expect(R39_F77_ROUTES[0].path).toEqual('prod/features/r39-f77');
  });
});
