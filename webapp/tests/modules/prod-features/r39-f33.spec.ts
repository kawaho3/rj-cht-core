import { ProdFeatureF33Component } from '../../../src/ts/modules/prod-features/r39-f33/r39-f33.component';
import { R39_F33_ROUTES } from '../../../src/ts/modules/prod-features/r39-f33/r39-f33.routes';

describe('ProdFeatureF33Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF33Component();
    expect(comp.featureId).toEqual('R39-F33');
    expect(comp.endpoint).toEqual('/api/v2/prod/i18n-compliance');
    expect(R39_F33_ROUTES[0].path).toEqual('prod/features/r39-f33');
  });
});
