import { ProdFeatureF04Component } from '../../../src/ts/modules/prod-features/r39-f04/r39-f04.component';
import { R39_F04_ROUTES } from '../../../src/ts/modules/prod-features/r39-f04/r39-f04.routes';

describe('ProdFeatureF04Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF04Component();
    expect(comp.featureId).toEqual('R39-F04');
    expect(comp.endpoint).toEqual('/api/v2/prod/voice-guidance');
    expect(R39_F04_ROUTES[0].path).toEqual('prod/features/r39-f04');
  });
});
