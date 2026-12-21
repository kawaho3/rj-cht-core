import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';
import { firstValueFrom, Subscription } from 'rxjs';
import { VaultSession } from './vault-session';
import { DbService } from '@mm-services/db.service';
import { SessionService } from '@mm-services/session.service';
import type { ProdFeatureDescriptor } from './prod-feature-registry';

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
  readonly vault = new VaultSession();

  constructor(
    private http: HttpClient,
    private route: ActivatedRoute,
    private db: DbService,
    private session: SessionService
  ) { }

  ngOnInit() {
    window.addEventListener('pagehide', this.vault.clear);
    window.addEventListener('offline', this.vault.clear);
    this.subscription = this.route.paramMap.subscribe(params => {
      this.id = params.get('featureId') || '';
      this.pending = undefined;
      this.loaded = this.reload();
    });
  }

  ngOnDestroy() {
    window.removeEventListener('pagehide', this.vault.clear);
    window.removeEventListener('offline', this.vault.clear);
    this.vault.clear();
    ++this.generation;
    this.subscription?.unsubscribe();
  }

  get simpleForm() {
    const allowed = ['number', 'string', 'boolean'];
    return this.feature && !this.isVault && Object.values(this.feature.fields).every(type => allowed.includes(type));
  }

  get isVault() {
    return this.feature?.slug === 'e2ee-vault';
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
    this.vault.clear();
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

  openVault(item: Item) {
    return this.vault.open(this.http, item);
  }

  sealVault() {
    return this.vault.create(async envelope => {
      this.draft = { ...envelope };
      await this.write();
    });
  }

  async write(item?: Item, status?: string) {
    if (this.busy || !this.feature || this.pending) {
      return;
    }
    this.vault.clear();
    const url = base + this.feature.slug;
    const key = crypto.randomUUID();
    if (item) {
      const body = { expectedVersion: item.version };
      this.pending = { key, url: url + '/' + encodeURIComponent(item.resourceId), method: status ? 'PUT' : 'DELETE',
        body: status ? { ...body, status } : body };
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
