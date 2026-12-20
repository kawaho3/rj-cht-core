import { ProdFeatureF80Component } from '../../../src/ts/modules/prod-features/r39-f80/r39-f80.component';
import { R39_F80_ROUTES } from '../../../src/ts/modules/prod-features/r39-f80/r39-f80.routes';

describe('ProdFeatureF80Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF80Component();
    expect(comp.featureId).toEqual('R39-F80');
    expect(comp.endpoint).toEqual('/api/v2/prod/autonomous-nl-ai-exec');
    expect(R39_F80_ROUTES[0].path).toEqual('prod/features/r39-f80');
  });
});
