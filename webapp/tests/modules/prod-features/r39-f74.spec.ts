import { ProdFeatureF74Component } from '../../../src/ts/modules/prod-features/r39-f74/r39-f74.component';
import { R39_F74_ROUTES } from '../../../src/ts/modules/prod-features/r39-f74/r39-f74.routes';

describe('ProdFeatureF74Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF74Component();
    expect(comp.featureId).toEqual('R39-F74');
    expect(comp.endpoint).toEqual('/api/v2/prod/patient-magic-link-pwa');
    expect(R39_F74_ROUTES[0].path).toEqual('prod/features/r39-f74');
  });
});
