import { ProdFeatureF29Component } from '../../../src/ts/modules/prod-features/r39-f29/r39-f29.component';
import { R39_F29_ROUTES } from '../../../src/ts/modules/prod-features/r39-f29/r39-f29.routes';

describe('ProdFeatureF29Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF29Component();
    expect(comp.featureId).toEqual('R39-F29');
    expect(comp.endpoint).toEqual('/api/v2/prod/voice-tts-command');
    expect(R39_F29_ROUTES[0].path).toEqual('prod/features/r39-f29');
  });
});
