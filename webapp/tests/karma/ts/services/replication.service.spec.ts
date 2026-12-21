import { TestBed } from '@angular/core/testing';
import sinon from 'sinon';
import { expect } from 'chai';
import { HttpClient } from '@angular/common/http';

import { ReplicationService } from '@mm-services/replication.service';
import { DbService } from '@mm-services/db.service';
import { of, throwError } from 'rxjs';
import { RulesEngineService } from '@mm-services/rules-engine.service';
import * as formMedia from '../../../../src/js/bootstrapper/form-media';


describe('Replication service', () => {
  let service:ReplicationService;
  let localDb;
  let remoteDb;
  let dbService;
  let http;
  let rulesEngineService;
  let syncMedia;

  beforeEach(() => {
    syncMedia = sinon.stub(formMedia, 'syncMedia').resolves();
    http = {
      get: sinon.stub(),
      post: sinon.stub(),
    };
    localDb = {
      allDocs: sinon.stub(),
      bulkDocs: sinon.stub(),
    };
    remoteDb = {
      bulkGet: sinon.stub(),
      get: sinon.stub(),
      getAttachment: sinon.stub(),
    };
    rulesEngineService = { monitorExternalChanges: sinon.stub() };

    dbService = sinon.stub();
    dbService.withArgs().returns(localDb);
    dbService.withArgs({ remote: true }).returns(remoteDb);

    TestBed.configureTestingModule({
      providers: [
        { provide: DbService, useValue: { get: dbService } },
        { provide: HttpClient, useValue: http },
        { provide: RulesEngineService, useValue: rulesEngineService },
      ]
    });

    service = TestBed.inject(ReplicationService);
  });

  afterEach(() => {
    sinon.restore();
  });

  describe('verified field sync', () => {
    const key = 'a'.repeat(64);
    const payload = {
      version: 1, documents: 1,
      manifest: 'a68101d0d465b949d32c722562460c4e7ea6dab85042d1d25987a7d07ebf2793',
      sequence: '51819d15ca163d6b6473ca4b8d5961e576c6f46aee8e99714ad930461f6e47f4',
    };
    const response = {
      last_seq: 'seq', doc_ids_revs: [{ id: 'one', rev: '1-a' }], field_sync: { key, payload },
    };
    let confirm;

    beforeEach(() => {
      confirm = sinon.stub(window, 'fetch');
      http.get.returns(of(response));
      localDb.allDocs.resolves({ rows: [] });
      localDb.get = sinon.stub().rejects({ status: 404 });
      localDb.put = sinon.stub().resolves({ rev: '0-1' });
      localDb.revsDiff = sinon.stub().resolves({});
      localDb.bulkDocs.resolves([]);
      remoteDb.bulkGet.resolves({ results: [{ docs: [{ ok: { _id: 'one', _rev: '1-a' } }] }] });
    });

    it('persists a receipt only after verifying the local revision', async () => {
      const receipt = {
        version: 1, id: 'b'.repeat(64), audit_checksum: 'c'.repeat(64), status: 'completed',
        total_steps: 3, completed_steps: 3,
      };
      confirm.resolves(new Response(JSON.stringify(receipt)));
      expect(await service.replicateFrom()).to.deep.equal({ read_docs: 1 });
      expect(localDb.revsDiff.args).to.deep.equal([[{ one: ['1-a'] }]]);
      expect(localDb.revsDiff.calledAfter(localDb.bulkDocs)).to.equal(true);
      expect(confirm.firstCall.args[1].headers['Idempotency-Key']).to.equal(key);
      expect(localDb.put.firstCall.args[0].status).to.equal('pending');
      expect(localDb.put.secondCall.args[0]).to.include({ key, _rev: '0-1', status: 'completed' });
    });

    const rejectPull = async message => {
      const failure = await service.replicateFrom().catch(err => err);
      expect(failure.message).to.equal(message);
      expect(confirm.called).to.equal(false);
      expect(localDb.put.called).to.equal(false);
    };

    it('rejects a modified manifest before writing', async () => {
      http.get.returns(of({ ...response, doc_ids_revs: [{ id: 'other', rev: '1-a' }] }));
      await rejectPull('Invalid field sync manifest');
      expect(localDb.bulkDocs.called).to.equal(false);
    });

    it('rejects a partial download', async () => {
      remoteDb.bulkGet.resolves({ results: [{ docs: [{ error: 'not_found' }] }] });
      await rejectPull('Incomplete field sync download');
    });

    it('rejects row errors and missing revisions', async () => {
      localDb.bulkDocs.onFirstCall().resolves([{ error: true }]);
      await rejectPull('Incomplete field sync write');
      localDb.revsDiff.resolves({ one: { missing: ['1-a'] } });
      await rejectPull('Missing local field sync revision');
    });

    it('rejects an unsuccessful purge', async () => {
      localDb.allDocs.resolves({ rows: [{ id: 'one', value: { rev: '1-a' } }, { id: 'old', value: { rev: '1' } }] });
      http.post.returns(of({ doc_ids: ['old'] }));
      localDb.bulkDocs.resolves([{ error: 'conflict' }]);
      await rejectPull('Incomplete field sync write');
    });

    it('rejects a purge outside the requested batch or a duplicate before modifying local records', async () => {
      localDb.allDocs.resolves({ rows: [{ id: 'one', value: { rev: '1-a' } }, { id: 'old', value: { rev: '1' } }] });
      for (const doc_ids of [['one'], ['unrequested'], ['old', 'old']]) {
        http.post.returns(of({ doc_ids }));
        await rejectPull('Invalid field sync deletion list');
      }
      expect(localDb.bulkDocs.called).to.equal(false);
    });

    it('requires one successful write per requested deletion before confirming', async () => {
      localDb.allDocs.resolves({ rows: [{ id: 'one', value: { rev: '1-a' } }, { id: 'old', value: { rev: '1' } }] });
      http.post.returns(of({ doc_ids: ['old'] }));
      for (const results of [[], [{ ok: true, id: 'other' }], [{ ok: false, id: 'old' }]]) {
        localDb.bulkDocs.resolves(results);
        await rejectPull('Incomplete field sync write');
      }
      localDb.bulkDocs.resolves([{ ok: true, id: 'old', rev: '2-a' }]);
      confirm.resolves(new Response('', { status: 503 }));
      expect(await service.replicateFrom()).to.deep.equal({ read_docs: 1 });
      expect(confirm.calledOnce).to.equal(true);
    });

    it('leaves failed form downloads for the next pull', async () => {
      const manifest = '688a06c89906423c224fe879d7804fb665e013c043d3302c5d804f3898ca192d';
      http.get.returns(of({
        ...response, doc_ids_revs: [{ id: 'form:a', rev: '2-b' }],
        field_sync: { key, payload: { ...payload, manifest } },
      }));
      remoteDb.get.rejects(new Error('offline'));
      await rejectPull('Incomplete field sync form download');
    });
  });

  describe('replicate from', () => {
    const FORM_STUB = { content_type: 'text/xml', digest: 'md5-x', length: 3, stub: true };

    it('should download form docs individually and other docs in batches', async () => {
      localDb.allDocs.resolves({ rows: [] });
      http.get.returns(of({
        doc_ids_revs: [
          { id: 'one', rev: '1-a' },
          { id: 'form:a', rev: '2-b' },
        ]
      }));
      remoteDb.bulkGet.resolves({ results: [{ docs: [{ ok: { _id: 'one', _rev: '1-a' } }] }] });
      remoteDb.get.resolves({ _id: 'form:a', _rev: '2-b', _attachments: { xml: FORM_STUB } });
      remoteDb.getAttachment.resolves('blob');
      localDb.bulkDocs.resolves([]);

      const resp = await service.replicateFrom();

      expect(resp).to.deep.equal({ read_docs: 2 });
      expect(remoteDb.bulkGet.args).to.deep.equal([[
        { docs: [{ id: 'one', rev: '1-a' }], attachments: true, revs: true }
      ]]);
      expect(remoteDb.get.args).to.deep.equal([['form:a', { rev: '2-b', revs: true }]]);
      expect(localDb.bulkDocs.args[0]).to.deep.equal([
        [{ _id: 'form:a', _rev: '2-b', _attachments: { xml: { content_type: 'text/xml', data: 'blob' } } }],
        { new_edits: false },
      ]);
      expect(rulesEngineService.monitorExternalChanges.callCount).to.equal(2);
      expect(rulesEngineService.monitorExternalChanges.args[0][0].docs[0]._id).to.equal('form:a');
    });

    it('should log forms that cannot be downloaded and continue with other docs', async () => {
      localDb.allDocs.resolves({ rows: [] });
      http.get.returns(of({ doc_ids_revs: [{ id: 'form:a', rev: '2-b' }, { id: 'one', rev: '1-a' }] }));
      remoteDb.get.rejects(new Error('form download failed'));
      remoteDb.bulkGet.resolves({ results: [{ docs: [{ ok: { _id: 'one', _rev: '1-a' } }] }] });
      localDb.bulkDocs.resolves([]);
      const consoleError = sinon.stub(console, 'error');

      expect(await service.replicateFrom()).to.deep.equal({ read_docs: 2 });

      expect(remoteDb.bulkGet.callCount).to.equal(1);
      expect(consoleError.args[0][0]).to.equal('Error downloading form [form:a]');
      expect(consoleError.args[0][1].message).to.equal('form download failed');
    });

    it('should not wait for form media and should only log media failures', async () => {
      localDb.allDocs.resolves({ rows: [] });
      http.get.returns(of({ doc_ids_revs: [] }));
      const consoleError = sinon.stub(console, 'error');
      let failMedia;
      syncMedia.returns(new Promise((_, reject) => failMedia = reject));

      expect(await service.replicateFrom()).to.deep.equal({ read_docs: 0 });
      expect(syncMedia.args).to.deep.equal([[localDb]]);
      expect(consoleError.callCount).to.equal(0);

      failMedia(new Error('quota'));
      await new Promise(resolve => setTimeout(resolve));

      expect(consoleError.args[0][0]).to.equal('Error downloading form media');
    });

    it('should do nothing when no updates are required', async () => {
      localDb.allDocs.resolves({
        rows: [
          { id: '1', value: { rev: 1 } },
          { id: '2', value: { rev: 1 } },
          { id: '3', value: { rev: 1 } },
        ]
      });
      http.get.returns(of({
        doc_ids_revs: [
          { id: '1', rev: 1 },
          { id: '2', rev: 1 },
          { id: '3', rev: 1 },
        ]
      }));
      const resp = await service.replicateFrom();

      expect(resp).to.deep.equal( { read_docs: 0 });
      expect(localDb.allDocs.args).to.deep.equal([[]]);
      expect(http.get.args).to.deep.equal([[
        '/api/v1/replication/get-ids',
        { responseType: 'json' },
      ]]);
      expect(remoteDb.bulkGet.callCount).to.equal(0);
      expect(localDb.bulkDocs.callCount).to.equal(0);
    });

    it('should download one batch of missing docs', async () => {
      localDb.allDocs.resolves({
        rows: [
          { id: 'd1', value: { rev: 1 } },
          { id: 'd2', value: { rev: 1 } },
          { id: 'd3', value: { rev: 1 } },
        ]
      });
      http.get.returns(of({
        doc_ids_revs: [
          { id: 'd1', rev: 1 },
          { id: 'd2', rev: 1 },
          { id: 'd3', rev: 2 },
          { id: 'd4', rev: 1 },
          { id: 'd5', rev: 1 },
        ]
      }));
      remoteDb.bulkGet.resolves({
        results: [
          { docs: [{ ok: { _id: 'd3', _rev: 2, f: 1 } }] },
          { docs: [{ ok: { _id: 'd4', _rev: 1, f: 1 } }] },
          { docs: [{ ok: { _id: 'd5', _rev: 1, f: 1 } }] },
        ]
      });

      const resp = await service.replicateFrom();
      expect(resp).to.deep.equal({ read_docs: 3 });

      expect(localDb.allDocs.args).to.deep.equal([[]]);
      expect(http.get.args).to.deep.equal([[
        '/api/v1/replication/get-ids',
        { responseType: 'json' },
      ]]);
      expect(remoteDb.bulkGet.args).to.deep.equal([[{
        docs: [
          { id: 'd3', rev: 2 },
          { id: 'd4', rev: 1 },
          { id: 'd5', rev: 1 },
        ],
        attachments: true,
        revs: true,
      }]]);
      const updatedDocs = [
        { _id: 'd3', _rev: 2, f: 1 },
        { _id: 'd4', _rev: 1, f: 1 },
        { _id: 'd5', _rev: 1, f: 1 },
      ];
      expect(localDb.bulkDocs.args).to.deep.equal([[ updatedDocs, { new_edits: false } ]]);
      expect(rulesEngineService.monitorExternalChanges.args).to.deep.equal([[{ docs: updatedDocs }]]);
    });

    it('should download multiple batches of missing docs', async () => {
      const nbr = 250;
      localDb.allDocs.resolves({
        rows: [
          { id: 'doc1', value: { rev: 1 } },
          { id: 'doc2', value: { rev: 1 } },
          { id: 'doc3', value: { rev: 1 } },
        ]
      });
      http.get.returns(of({
        doc_ids_revs: [
          { id: 'doc1', rev: 1 },
          { id: 'doc2', rev: 1 },
          { id: 'doc3', rev: 1 },
          ...Array
            .from({ length: nbr })
            .map((_, idx) => ({ id: `d${idx}`, rev: 1 })),
        ]
      }));
      remoteDb.bulkGet
        .onCall(0).resolves({
          results: Array
            .from({ length: 100 })
            .map((_, idx) => ({ docs: [{ ok: { _id: `d${idx}`, _rev: 1, f: 1 } }] }))
        })
        .onCall(1).resolves({
          results: Array
            .from({ length: 100 })
            .map((_, idx) => ({ docs: [{ ok: { _id: `d${idx + 100}`, _rev: 1, f: 1 } }] }))
        })
        .onCall(2).resolves({
          results: Array
            .from({ length: 50 })
            .map((_, idx) => ({ docs: [{ ok: { _id: `d${idx + 200}`, _rev: 1, f: 1 } }] }))
        });

      const resp = await service.replicateFrom();
      expect(resp).to.deep.equal({ read_docs: nbr });

      expect(localDb.allDocs.args).to.deep.equal([[]]);
      expect(http.get.args).to.deep.equal([[
        '/api/v1/replication/get-ids',
        { responseType: 'json' },
      ]]);
      expect(remoteDb.bulkGet.args).to.deep.equal([
        [{
          docs: Array
            .from({ length: 100 })
            .map((_, idx) => ({ id: `d${idx}`, rev: 1 })),
          attachments: true,
          revs: true,
        }],
        [{
          docs: Array
            .from({ length: 100 })
            .map((_, idx) => ({ id: `d${idx + 100}`, rev: 1 })),
          attachments: true,
          revs: true,
        }],
        [{
          docs: Array
            .from({ length: 50 })
            .map((_, idx) => ({ id: `d${idx + 200}`, rev: 1 })),
          attachments: true,
          revs: true,
        }]
      ]);

      const docBatches = [
        Array.from({ length: 100 }).map((_, idx) => ({ _id: `d${idx}`, _rev: 1, f: 1 })),
        Array.from({ length: 100 }).map((_, idx) => ({ _id: `d${idx + 100}`, _rev: 1, f: 1 })),
        Array.from({ length: 50 }).map((_, idx) => ({ _id: `d${idx + 200}`, _rev: 1, f: 1 }))
      ];

      expect(localDb.bulkDocs.args).to.deep.equal([
        [ docBatches[0], { new_edits: false } ],
        [ docBatches[1], { new_edits: false } ],
        [ docBatches[2], { new_edits: false } ],
      ]);
      expect(rulesEngineService.monitorExternalChanges.args).to.deep.equal([
        [{ docs: docBatches[0] }],
        [{ docs: docBatches[1] }],
        [{ docs: docBatches[2] }],
      ]);
    });

    it('should purge one batch of deletes', async () => {
      localDb.allDocs.resolves({
        rows: [
          { id: '1', value: { rev: 1 } },
          { id: '2', value: { rev: 1 } },
          { id: '3', value: { rev: 1 } },
          { id: '4', value: { rev: 1 } },
          { id: '5', value: { rev: 1 } },
          { id: '6', value: { rev: 1 } },
        ]
      });
      http.get.returns(of({
        doc_ids_revs: [
          { id: '1', rev: 1 },
          { id: '3', rev: 1 },
          { id: '5', rev: 1 },
        ]
      }));
      http.post.returns(of({ doc_ids: ['2', '6'] }));
      const resp = await service.replicateFrom();

      expect(resp).to.deep.equal( { read_docs: 2 });
      expect(localDb.allDocs.args).to.deep.equal([[]]);
      expect(http.get.args).to.deep.equal([[
        '/api/v1/replication/get-ids',
        { responseType: 'json' },
      ]]);
      expect(remoteDb.bulkGet.callCount).to.equal(0);
      expect(http.post.args).to.deep.equal([[
        '/api/v1/replication/get-deletes',
        { doc_ids: ['2', '4', '6'] },
        { responseType: 'json' },
      ]]);
      expect(localDb.bulkDocs.args).to.deep.equal([[
        [
          { _id: '2', _rev: 1, _deleted: true, purged: true },
          { _id: '6', _rev: 1, _deleted: true, purged: true },
        ]
      ]]);
    });

    it('should purge multiple batches of deletes', async () => {
      localDb.allDocs.resolves({
        rows: [
          { id: '1', value: { rev: 1 } },
          { id: '2', value: { rev: 1 } },
          { id: '3', value: { rev: 1 } },
          ...Array
            .from({ length: 285 })
            .map((_, idx) => ({ id: `d${idx}`, value: { rev: 1 } })),
        ]
      });
      http.get.returns(of({
        doc_ids_revs: [
          { id: '1', rev: 1 },
          { id: '2', rev: 1 },
          { id: '3', rev: 1 },
        ]
      }));
      http.post.onCall(0).returns(of({
        doc_ids: Array.from({ length: 100 }).map((_, idx) => `d${idx}`),
      }));
      http.post.onCall(1).returns(of({
        doc_ids: Array.from({ length: 100 }).map((_, idx) => `d${idx + 100}`),
      }));
      http.post.onCall(2).returns(of({
        doc_ids: Array.from({ length: 85 }).map((_, idx) => `d${idx + 200}`),
      }));

      const resp = await service.replicateFrom();
      expect(resp).to.deep.equal({ read_docs: 285 });

      expect(http.post.args).to.deep.equal([
        [
          '/api/v1/replication/get-deletes',
          { doc_ids: Array.from({ length: 100 }).map((_, idx) => `d${idx}`) },
          { responseType: 'json' },
        ],
        [
          '/api/v1/replication/get-deletes',
          { doc_ids: Array.from({ length: 100 }).map((_, idx) => `d${idx + 100}`) },
          { responseType: 'json' },
        ],
        [
          '/api/v1/replication/get-deletes',
          { doc_ids: Array.from({ length: 85 }).map((_, idx) => `d${idx + 200}`) },
          { responseType: 'json' },
        ]
      ]);
      expect(localDb.bulkDocs.args).to.deep.equal([
        [
          Array
            .from({ length: 100 })
            .map((_, idx) => ({ _id: `d${idx}`, _rev: 1, _deleted: true, purged: true })),
        ],
        [
          Array
            .from({ length: 100 })
            .map((_, idx) => ({ _id: `d${idx + 100}`, _rev: 1, _deleted: true, purged: true })),
        ],
        [
          Array
            .from({ length: 85 })
            .map((_, idx) => ({ _id: `d${idx + 200}`, _rev: 1, _deleted: true, purged: true }))
        ]
      ]);
    });

    describe('errors', () => {
      it('should throw remote docs errors', async () => {
        http.get.returns(throwError(() => new Error('omg')));
        try {
          await service.replicateFrom();
          expect.fail('Should have thrown');
        } catch (err) {
          expect(err.message).to.equal('omg');
          expect(localDb.allDocs.callCount).to.equal(0);
          expect(localDb.bulkDocs.callCount).to.equal(0);
          expect(remoteDb.bulkGet.callCount).to.equal(0);
          expect(http.post.callCount).to.equal(0);
        }
      });

      it('should throw local docs errors', async () => {
        http.get.returns(of({
          doc_ids_revs: [
            { id: '1', rev: 1 },
            { id: '2', rev: 1 },
            { id: '3', rev: 1 },
          ]
        }));
        localDb.allDocs.rejects(new Error('alldocsfail'));
        try {
          await service.replicateFrom();
          expect.fail('Should have thrown');
        } catch (err) {
          expect(err.message).to.equal('alldocsfail');
          expect(localDb.bulkDocs.callCount).to.equal(0);
          expect(remoteDb.bulkGet.callCount).to.equal(0);
          expect(http.post.callCount).to.equal(0);
        }
      });

      it('should throw download docs errors', async () => {
        localDb.allDocs.resolves({
          rows: [
            { id: 'd1', value: { rev: 1 } },
            { id: 'd2', value: { rev: 1 } },
            { id: 'd3', value: { rev: 1 } },
          ]
        });
        http.get.returns(of({
          doc_ids_revs: [
            { id: 'd1', rev: 1 },
            { id: 'd2', rev: 1 },
            { id: 'd3', rev: 2 },
            { id: 'd4', rev: 1 },
            { id: 'd5', rev: 1 },
          ]
        }));
        remoteDb.bulkGet.rejects(new Error('bulkgeterror'));

        try {
          await service.replicateFrom();
          expect.fail('Should have thrown');
        } catch (err) {
          expect(err.message).to.equal('bulkgeterror');
          expect(localDb.bulkDocs.callCount).to.equal(0);
          expect(http.post.callCount).to.equal(0);
        }
      });

      it('should throw local save errors', async () => {
        localDb.allDocs.resolves({
          rows: [
            { id: 'd1', value: { rev: 1 } },
            { id: 'd2', value: { rev: 1 } },
            { id: 'd3', value: { rev: 1 } },
          ]
        });
        http.get.returns(of({
          doc_ids_revs: [
            { id: 'd1', rev: 1 },
            { id: 'd2', rev: 1 },
            { id: 'd3', rev: 2 },
            { id: 'd4', rev: 1 },
            { id: 'd5', rev: 1 },
          ]
        }));
        remoteDb.bulkGet.resolves({
          results: [
            { docs: [{ ok: { _id: 'd3', _rev: 2, f: 1 } }] },
            { docs: [{ ok: { _id: 'd4', _rev: 1, f: 1 } }] },
            { docs: [{ ok: { _id: 'd5', _rev: 1, f: 1 } }] },
          ]
        });
        localDb.bulkDocs.rejects(new Error('bulkdocserr'));
        try {
          await service.replicateFrom();
          expect.fail('Should have thrown');
        } catch (err) {
          expect(err.message).to.equal('bulkdocserr');
          expect(http.post.callCount).to.equal(0);
        }
      });

      it('should throw download deletes errors', async () => {
        localDb.allDocs.resolves({
          rows: [
            { id: '1', value: { rev: 1 } },
            { id: '2', value: { rev: 1 } },
            { id: '3', value: { rev: 1 } },
            { id: '4', value: { rev: 1 } },
            { id: '5', value: { rev: 1 } },
            { id: '6', value: { rev: 1 } },
          ]
        });
        http.get.returns(of({
          doc_ids_revs: [
            { id: '1', rev: 1 },
            { id: '3', rev: 1 },
            { id: '5', rev: 1 },
          ]
        }));
        http.post.returns(throwError(() => new Error('getdeleteserror')));
        try {
          await service.replicateFrom();
          expect.fail('Should have thrown');
        } catch (err) {
          expect(err.message).to.equal('getdeleteserror');
          expect(localDb.bulkDocs.callCount).to.equal(0);
        }
      });

      it('should throw save deletes errors', async () => {
        localDb.allDocs.resolves({
          rows: [
            { id: '1', value: { rev: 1 } },
            { id: '2', value: { rev: 1 } },
            { id: '3', value: { rev: 1 } },
            { id: '4', value: { rev: 1 } },
            { id: '5', value: { rev: 1 } },
            { id: '6', value: { rev: 1 } },
          ]
        });
        http.get.returns(of({
          doc_ids_revs: [
            { id: '1', rev: 1 },
            { id: '3', rev: 1 },
            { id: '5', rev: 1 },
          ]
        }));
        http.post.returns(of({ doc_ids: ['2', '6'] }));
        localDb.bulkDocs.rejects(new Error('bulkdocserror2'));

        try {
          await service.replicateFrom();
          expect.fail('Should have thrown');
        } catch (err) {
          expect(err.message).to.equal('bulkdocserror2');
        }
      });
    });
  });
});
