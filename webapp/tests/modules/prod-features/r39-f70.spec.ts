import { ProdFeatureF70Component } from '../../../src/ts/modules/prod-features/r39-f70/r39-f70.component';
import { R39_F70_ROUTES } from '../../../src/ts/modules/prod-features/r39-f70/r39-f70.routes';

describe('ProdFeatureF70Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF70Component();
    expect(comp.featureId).toEqual('R39-F70');
    expect(comp.endpoint).toEqual('/api/v2/prod/gamified-voice-quizzes');
    expect(R39_F70_ROUTES[0].path).toEqual('prod/features/r39-f70');
  });
});
