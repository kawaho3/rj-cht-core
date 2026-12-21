import { ProdFeatureF10Component } from '../../../src/ts/modules/prod-features/r39-f10/r39-f10.component';
import { R39_F10_ROUTES } from '../../../src/ts/modules/prod-features/r39-f10/r39-f10.routes';

describe('ProdFeatureF10Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF10Component();
    expect(comp.featureId).toEqual('R39-F10');
    expect(comp.endpoint).toEqual('/api/v2/prod/ai-router-dlp');
    expect(R39_F10_ROUTES[0].path).toEqual('prod/features/r39-f10');
  });
});
