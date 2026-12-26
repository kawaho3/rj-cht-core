import { ProdFeatureF44Component } from '../../../src/ts/modules/prod-features/r39-f44/r39-f44.component';
import { R39_F44_ROUTES } from '../../../src/ts/modules/prod-features/r39-f44/r39-f44.routes';

describe('ProdFeatureF44Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF44Component();
    expect(comp.featureId).toEqual('R39-F44');
    expect(comp.endpoint).toEqual('/api/v2/prod/hipaa-e2ee-phi-vault');
    expect(R39_F44_ROUTES[0].path).toEqual('prod/features/r39-f44');
  });
});
