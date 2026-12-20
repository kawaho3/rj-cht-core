import { ProdFeatureF35Component } from '../../../src/ts/modules/prod-features/r39-f35/r39-f35.component';
import { R39_F35_ROUTES } from '../../../src/ts/modules/prod-features/r39-f35/r39-f35.routes';

describe('ProdFeatureF35Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF35Component();
    expect(comp.featureId).toEqual('R39-F35');
    expect(comp.endpoint).toEqual('/api/v2/prod/autonomous-agent-v2');
    expect(R39_F35_ROUTES[0].path).toEqual('prod/features/r39-f35');
  });
});
