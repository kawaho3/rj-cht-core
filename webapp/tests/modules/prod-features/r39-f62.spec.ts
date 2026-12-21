import { ProdFeatureF62Component } from '../../../src/ts/modules/prod-features/r39-f62/r39-f62.component';
import { R39_F62_ROUTES } from '../../../src/ts/modules/prod-features/r39-f62/r39-f62.routes';

describe('ProdFeatureF62Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF62Component();
    expect(comp.featureId).toEqual('R39-F62');
    expect(comp.endpoint).toEqual('/api/v2/prod/qr-referral-pdf');
    expect(R39_F62_ROUTES[0].path).toEqual('prod/features/r39-f62');
  });
});
