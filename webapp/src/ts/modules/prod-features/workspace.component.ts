import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';
import { firstValueFrom, Subscription } from 'rxjs';
import { DbService } from '@mm-services/db.service';
import { SessionService } from '@mm-services/session.service';
import type { ProdFeatureDescriptor } from './prod-feature-registry';

const receiptEndpoints = new Map([
  ['offline-field-sync', 'offline-first-chw-field-sync-hardening'],
  ['dedicated-phi-zone', 'dedicated-hipaa-phi-isolated-vpc-zone'],
  ['fhir-dhis2-bridge', 'fhir-r4-dhis2-interoperability-bridge']
]);

interface Item {
  resourceId: string;
  version: number;
  status: string;
}

interface Pending {
  method: string;
  url: string;
  body: object;
  key: string;
}

const directoryId = '_local/prod-feature-directory';
const base = '/api/v2/prod/';

@Component({
  selector: 'mm-feature-workspace',
  imports: [CommonModule, FormsModule, RouterLink, TranslatePipe],
  templateUrl: './workspace.component.html',
  styles: [`
    :host { display: block; overflow: auto; padding: 1rem; height: 100%; }
    section { max-width: 52rem; margin: auto; }
    article, form { padding: 1rem; border-bottom: 1px solid #ccc; overflow-wrap: anywhere; }
    label, input { display: block; max-width: 100%; }
    button, a { margin: .35rem; min-height: 2.8rem; }
    nav a { display: block; text-transform: capitalize; }
  `]
})
export class WorkspaceComponent implements OnInit, OnDestroy {
  private subscription?: Subscription;
  private generation = 0;
  loaded: Promise<void> = Promise.resolve();
  private pending?: Pending;
  private id = '';
  features: ProdFeatureDescriptor[] = [];
  feature?: ProdFeatureDescriptor;
  items: Item[] = [];
  draft: Record<string, string | number | boolean> = {};
  nextCursor: string | null = null;
  error = '';
  busy = false;
  confirming = '';
  savedNames: string[] = [];
  cacheError = false;

  constructor(
    private http: HttpClient,
    private route: ActivatedRoute,
    private db: DbService,
    private session: SessionService
  ) { }

  ngOnInit() {
    this.subscription = this.route.paramMap.subscribe(params => {
      this.id = params.get('featureId') || '';
      this.pending = undefined;
      this.loaded = this.reload();
    });
  }

  ngOnDestroy() {
    ++this.generation;
    this.subscription?.unsubscribe();
  }

  get visibleFields() {
    if (!this.feature || !receiptEndpoints.has(this.feature.slug)) {
      return this.feature?.fields || {};
    }
    return { receiptId: 'string' };
  }

  private async stageReceipt(slug: string, url: string, key: string) {
    const id = this.draft.receiptId;
    if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id)) {
      this.error = 'prod.error';
      return;
    }
    const generation = this.generation;
    this.busy = true;
    try {
      const endpoint = '/api/v2/rj_cht_core/' + receiptEndpoints.get(slug) + '/' + id;
      const reply = await firstValueFrom(this.http.get<{ id: string; audit_checksum: string }>(endpoint, {
        headers: { 'X-CHT-Receipt': '1' }, observe: 'response'
      }));
      if (generation !== this.generation) {
        return;
      }
      const proof = reply.headers.get('X-CHT-Receipt');
      if (!proof || reply.body?.id !== id || !/^[0-9a-f]{64}$/.test(reply.body.audit_checksum)) {
        this.error = 'prod.error';
        return;
      }
      this.pending = { key, url, method: 'POST', body: {
        resourceId: reply.body.audit_checksum, receiptId: id, receiptProof: proof
      } };
    } catch (err) {
      if (generation === this.generation) {
        this.error = err.status === 0 ? 'prod.offline' : 'prod.error';
      }
    } finally {
      if (generation === this.generation) {
        this.busy = false;
      }
    }
  }

  get simpleForm() {
    const allowed = ['number', 'string', 'boolean'];
    return this.feature && Object.values(this.feature.fields).every(type => allowed.includes(type));
  }

  get canRetry() {
    return !!this.pending;
  }

  private async cacheNames(names?: string[]) {
    if (this.session.isOnlineOnly()) {
      return [];
    }
    const db = this.db.get({ remote: false });
    let current;
    try {
      current = await db.get(directoryId);
    } catch (err) {
      if (err.status !== 404) {
        throw err;
      }
    }
    if (names) {
      await db.put({ _id: directoryId, _rev: current?._rev, names });
    }
    return current?.names || [];
  }

  async reload() {
    const generation = ++this.generation;
    this.busy = true;
    this.error = '';
    this.cacheError = false;
    this.confirming = '';
    this.draft = {};
    this.items = [];
    this.savedNames = [];
    this.nextCursor = null;
    this.feature = undefined;
    this.features = [];
    try {
      const result = await firstValueFrom(this.http.get<{features: ProdFeatureDescriptor[]}>(base + 'catalog'));
      if (generation !== this.generation) {
        return;
      }
      this.features = result.features;
      this.cacheNames(this.features.map(f => f.slug)).catch(() => this.cacheError = true);
      if (this.id) {
        this.feature = this.features.find(f => f.featureId.toLowerCase() === this.id);
        if (!this.feature) {
          this.error = 'prod.error';
          return;
        }
        await this.more();
      }
    } catch (err) {
      if (generation === this.generation) {
        this.error = err.status === 0 ? 'prod.offline' : 'prod.error';
        if (err.status === 0) {
          try {
            const names = await this.cacheNames();
            if (generation === this.generation) {
              this.savedNames = names;
            }
          } catch {
            this.cacheError = true;
          }
        }
      }
    } finally {
      if (generation === this.generation) {
        this.busy = false;
      }
    }
  }

  async more() {
    const generation = this.generation;
    this.busy = true;
    const params = { cursor: this.nextCursor || '' };
    try {
      const page = await firstValueFrom(this.http.get<{items: Item[]; nextCursor: string | null}>(
        base + this.feature!.slug, { params }
      ));
      if (generation === this.generation) {
        this.items = this.items.concat(page.items);
        this.nextCursor = page.nextCursor;
      }
    } catch {
      if (generation === this.generation) {
        this.items = [];
        this.error = 'prod.error';
      }
    } finally {
      if (generation === this.generation) {
        this.busy = false;
      }
    }
  }

  async write(item?: Item, status?: string) {
    if (this.busy || !this.feature || this.pending) {
      return;
    }
    const url = base + this.feature.slug;
    const key = crypto.randomUUID();
    if (item) {
      const body = { expectedVersion: item.version };
      this.pending = { key, url: url + '/' + encodeURIComponent(item.resourceId), method: status ? 'PUT' : 'DELETE',
        body: status ? { ...body, status } : body };
    } else if (receiptEndpoints.has(this.feature.slug)) {
      await this.stageReceipt(this.feature.slug, url, key);
      if (!this.pending) {
        return;
      }
    } else {
      this.pending = { key, url, method: 'POST', body: { ...this.draft } };
    }
    await this.retry();
  }

  cancelRetry() {
    this.pending = undefined;
    return this.reload();
  }

  async retry() {
    if (!this.pending) {
      return this.reload();
    }
    const request = this.pending;
    const generation = this.generation;
    this.busy = true;
    const headers = { 'X-CHT-Request': '1', 'Idempotency-Key': request.key };
    try {
      await firstValueFrom(this.http.request(request.method, request.url, { headers, body: request.body }));
      if (generation === this.generation) {
        this.pending = undefined;
        await this.reload();
      }
    } catch (err) {
      if (generation === this.generation) {
        this.busy = false;
        this.items = [];
        this.error = err.status === 409 ? 'prod.conflict' : 'prod.error';
        if (err.status >= 400 && err.status < 500 && err.status !== 429) {
          this.pending = undefined;
        }
      }
    }
  }
}
