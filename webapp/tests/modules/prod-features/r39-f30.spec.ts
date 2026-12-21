import { ProdFeatureF30Component } from '../../../src/ts/modules/prod-features/r39-f30/r39-f30.component';
import { R39_F30_ROUTES } from '../../../src/ts/modules/prod-features/r39-f30/r39-f30.routes';

describe('ProdFeatureF30Component', () => {
  it('registers isolated route and binds feature endpoint', () => {
    const comp = new ProdFeatureF30Component();
    expect(comp.featureId).toEqual('R39-F30');
    expect(comp.endpoint).toEqual('/api/v2/prod/neural-ocr-ingest');
    expect(R39_F30_ROUTES[0].path).toEqual('prod/features/r39-f30');
  });
});
