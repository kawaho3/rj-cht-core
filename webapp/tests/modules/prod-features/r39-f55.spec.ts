import { ProdFeatureF55Component } from '../../../src/ts/modules/prod-features/r39-f55/r39-f55.component';
import { R39_F55_ROUTES } from '../../../src/ts/modules/prod-features/r39-f55/r39-f55.routes';

describe('ProdFeatureF55Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF55Component();
    expect(comp.featureId).toEqual('R39-F55');
    expect(comp.endpoint).toEqual('/api/v2/prod/cold-chain-vaccine-ledger');
    expect(R39_F55_ROUTES[0].path).toEqual('prod/features/r39-f55');
  });
});
