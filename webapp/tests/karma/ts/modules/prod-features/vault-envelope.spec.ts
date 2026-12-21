import { expect } from 'chai';
import { TestBed } from '@angular/core/testing';
import { HttpClient } from '@angular/common/http';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { Envelope, recover, seal } from '@mm-modules/prod-features/vault-envelope';
import { VaultSession } from '@mm-modules/prod-features/vault-session';

describe('Local vault encryption and recovery', () => {
  const secret = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
  const message = 'Synthetic note · नमस्ते';
  let http: HttpTestingController;
  let api: HttpClient;
  let session: VaultSession;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    http = TestBed.inject(HttpTestingController);
    api = TestBed.inject(HttpClient);
    session = new VaultSession();
  });

  afterEach(() => {
    session.clear();
    http.verify();
  });

  const rejects = async (action: Promise<unknown>) => {
    const failed = await action.then(() => false, () => true);
    expect(failed).to.equal(true);
  };

  it('recovers a serialized envelope and reseals under an independent wrapping key', async () => {
    const first = secret();
    const second = secret();
    const envelope = await seal(message, first);
    const saved = JSON.parse(JSON.stringify(envelope));
    const next = await seal(await recover(saved, first), second);
    expect(next.resourceId).not.to.equal(envelope.resourceId);
    expect(next.envelopeIv).not.to.equal(envelope.envelopeIv);
    expect(next.wrappedKey).not.to.equal(envelope.wrappedKey);
    expect(await recover(next, second)).to.equal(message);
    await rejects(recover(next, first));
    await rejects(recover(envelope, second));
  });

  it('rejects altered metadata, ciphertext, tag or wrapping key without rendering a partial note', async () => {
    const key = secret();
    const item = await seal(message, key);
    const other = await seal(message, key);
    const fields = ['resourceId', 'envelopeIv', 'envelopeTag', 'wrappedKey', 'ciphertextB64', 'commitmentSha256'];
    for (const field of fields) {
      await rejects(recover({ ...item, [field]: other[field] }, key));
    }
    await rejects(seal(' ', key));
    await rejects(seal('x'.repeat(65537), key));
    await rejects(seal(message, 'short'));
  });

  it('sends only ciphertext, refreshes access before opening, and clears on a session change', async () => {
    const key = secret();
    session.key = key;
    session.text = message;
    const records: Envelope[] = [];
    await session.create(body => {
      records.push(body);
      return Promise.resolve();
    });
    expect(records).to.have.length(1);
    expect(JSON.stringify(records)).not.to.include(message);
    expect(JSON.stringify(records)).not.to.include(key);
    expect(session.text).to.equal('');
    expect(session.key).to.equal('');
    const item = { ...records[0], status: 'sealed', version: 1, envelopeVersion: 1 };
    const url = '/api/v2/prod/e2ee-vault/' + item.resourceId;
    session.key = key;
    const opened = session.open(api, item);
    http.expectOne(url).flush({ item });
    await opened;
    expect(session.text).to.equal(message);
    session.key = key;
    const late = session.open(api, item);
    session.clear();
    http.expectOne(url).flush({ item });
    await late;
    expect(session.text).to.equal('');
    session.key = key;
    const denied = session.open(api, item);
    http.expectOne(url).flush({}, { status: 403, statusText: 'Denied' });
    await denied;
    expect(session.text).to.equal('');
    expect(session.failed).to.equal(true);
  });
});
