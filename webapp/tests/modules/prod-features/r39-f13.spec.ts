import { ProdFeatureF13Component } from '../../../src/ts/modules/prod-features/r39-f13/r39-f13.component';
import { R39_F13_ROUTES } from '../../../src/ts/modules/prod-features/r39-f13/r39-f13.routes';

describe('ProdFeatureF13Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF13Component();
    expect(comp.featureId).toEqual('R39-F13');
    expect(comp.endpoint).toEqual('/api/v2/prod/cloudevents-outbox');
    expect(R39_F13_ROUTES[0].path).toEqual('prod/features/r39-f13');
  });
});
