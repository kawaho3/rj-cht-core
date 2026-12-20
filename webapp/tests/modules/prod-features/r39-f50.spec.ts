import { ProdFeatureF50Component } from '../../../src/ts/modules/prod-features/r39-f50/r39-f50.component';
import { R39_F50_ROUTES } from '../../../src/ts/modules/prod-features/r39-f50/r39-f50.routes';

describe('ProdFeatureF50Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF50Component();
    expect(comp.featureId).toEqual('R39-F50');
    expect(comp.endpoint).toEqual('/api/v2/prod/telehealth-escalation-queue');
    expect(R39_F50_ROUTES[0].path).toEqual('prod/features/r39-f50');
  });
});
