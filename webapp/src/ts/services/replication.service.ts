import { Injectable } from '@angular/core';
import { lastValueFrom } from 'rxjs';
import { DbService } from './db.service';
import { HttpClient } from '@angular/common/http';
import { RulesEngineService } from '@mm-services/rules-engine.service';
import * as fieldSync from '../../js/bootstrapper/field-sync';
import * as formMedia from '../../js/bootstrapper/form-media';

@Injectable({
  providedIn: 'root'
})
export class ReplicationService {
  constructor(
    private dbService:DbService,
    private http:HttpClient,
    private rulesEngineService:RulesEngineService,
  ) {
  }

  private readonly BATCH_SIZE=100;

  async replicateFrom():Promise<{ read_docs: number }> {
    const response = await this.getRemoteDocs();
    const ticket = await fieldSync.verifyManifest(response);
    const remoteDocIdsRevs = response.doc_ids_revs;
    const localDocs = await this.dbService.get().allDocs();

    const localIdRevMap = Object.assign({}, ...localDocs.rows.map(row => ({ [row.id]: row.value?.rev })));
    const remoteIdRevMap = Object.assign({}, ...remoteDocIdsRevs.map(({ id, rev }) => ({ [id]: rev })));

    const nbrDownloaded = await this.getMissingDocs(localIdRevMap, remoteDocIdsRevs, !!ticket);
    const nbrDeleted = await this.getDeletesAndPurges(localIdRevMap, remoteIdRevMap, !!ticket);
    await fieldSync.checkpoint(this.dbService.get(), ticket, remoteDocIdsRevs);
    this.syncFormMedia();
    return { read_docs: nbrDeleted + nbrDownloaded };
  }

  private getRemoteDocs() {
    const getIdsReq = this.http.get<{ doc_ids_revs: { id; rev }[], field_sync?: unknown, last_seq?: unknown }>(
      '/api/v1/replication/get-ids',
      { responseType: 'json' }
    );
    return lastValueFrom(getIdsReq);
  }

  private async getMissingDocs(localIdRevMap, remoteDocIdsRevs, strict:boolean):Promise<number> {
    const docIdRevsToDownload = remoteDocIdsRevs
      .filter(({ id, rev }) => !localIdRevMap[id] || localIdRevMap[id] !== rev);
    const nbrDocs = docIdRevsToDownload.length;
    const docsToBatch = docIdRevsToDownload.filter(({ id }) => !formMedia.isFormId(id));

    for (const formIdRev of docIdRevsToDownload.filter(({ id }) => formMedia.isFormId(id))) {
      try {
        await this.downloadForm(formIdRev);
      } catch (err) {
        if (strict) {
          throw new Error('Incomplete field sync form download');
        }
        console.error(`Error downloading form [${formIdRev.id}]`, err);
      }
    }

    while (docsToBatch.length) {
      const batch = docsToBatch.splice(0, this.BATCH_SIZE);
      await this.downloadDocsBatch(batch, strict);
    }

    return nbrDocs;
  }

  private async getDeletesAndPurges(localIdRevMap, remoteIdRevMap, strict:boolean):Promise<number> {
    const missingRemoteIds = Object.keys(localIdRevMap).filter(id => !remoteIdRevMap[id]);
    let nbrDeletes = 0;

    while (missingRemoteIds.length) {
      const batch = missingRemoteIds.splice(0, this.BATCH_SIZE);
      const getDeleteListReq =  this.http.post<{ doc_ids: []}>(
        '/api/v1/replication/get-deletes',
        { doc_ids: batch },
        { responseType: 'json' }
      );
      const localIdsToDelete = (await lastValueFrom(getDeleteListReq)).doc_ids;
      if (strict) {
        fieldSync.verifyDeleteList(batch, localIdsToDelete);
      }
      const deleteDocs = localIdsToDelete
        .map(id => ({ _id: id, _rev: localIdRevMap[id], _deleted: true, purged: true }));
      const results = await this.dbService.get().bulkDocs(deleteDocs);
      if (strict) {
        fieldSync.verifyWrites(results, localIdsToDelete);
      }
      nbrDeletes += deleteDocs.length;
    }
    return nbrDeletes;
  }

  private async downloadForm(formIdRev):Promise<void> {
    const doc = await formMedia.replicateFormDoc(this.dbService.get({ remote: true }), this.dbService.get(), formIdRev);
    this.rulesEngineService.monitorExternalChanges({ docs: [doc] });
  }

  private syncFormMedia():void {
    formMedia
      .syncMedia(this.dbService.get())
      .catch(err => console.error('Error downloading form media', err));
  }

  private async downloadDocsBatch(batch, strict:boolean):Promise<void> {
    const res = await this.dbService.get({ remote: true }).bulkGet({ docs: batch, attachments: true, revs: true });
    const docs = res.results
      .map(result => result.docs && result.docs[0] && result.docs[0].ok)
      .filter(doc => doc);
    if (strict) {
      fieldSync.verifyBatch(batch, docs);
    }
    const results = await this.dbService.get().bulkDocs(docs, { new_edits: false });
    if (strict) {
      fieldSync.verifyWrites(results);
    }
    this.rulesEngineService.monitorExternalChanges({ docs });
  }
}
