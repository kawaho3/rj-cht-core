import { ProdFeatureF66Component } from '../../../src/ts/modules/prod-features/r39-f66/r39-f66.component';
import { R39_F66_ROUTES } from '../../../src/ts/modules/prod-features/r39-f66/r39-f66.routes';

describe('ProdFeatureF66Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF66Component();
    expect(comp.featureId).toEqual('R39-F66');
    expect(comp.endpoint).toEqual('/api/v2/prod/xform-schema-upcaster');
    expect(R39_F66_ROUTES[0].path).toEqual('prod/features/r39-f66');
  });
});
