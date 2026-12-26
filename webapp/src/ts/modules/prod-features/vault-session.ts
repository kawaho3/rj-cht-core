import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { Envelope, recover, seal } from './vault-envelope';

interface RecordEnvelope extends Envelope {
  envelopeVersion: number;
  version: number;
  status: string;
}

export class VaultSession {
  key = '';
  text = '';
  busy = false;
  failed = false;
  private generation = 0;
  private timer?: number;

  clear = () => {
    ++this.generation;
    window.clearTimeout(this.timer);
    this.key = '';
    this.text = '';
    this.busy = false;
    this.failed = false;
  };

  expire() {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(this.clear, 60000);
  }

  async create(save: (body: Envelope) => Promise<void>) {
    if (this.busy) {
      return;
    }
    const generation = ++this.generation;
    this.busy = true;
    try {
      const envelope = await seal(this.text, this.key);
      if (generation === this.generation) {
        this.clear();
        await save(envelope);
      }
    } catch {
      if (generation === this.generation) {
        this.clear();
        this.failed = true;
      }
    }
  }

  async open(http: HttpClient, row: { resourceId: string; version: number }) {
    if (this.busy) {
      return;
    }
    const key = this.key;
    this.clear();
    const generation = this.generation;
    this.busy = true;
    try {
      const url = '/api/v2/prod/e2ee-vault/' + encodeURIComponent(row.resourceId);
      const { item } = await firstValueFrom(http.get<{ item: RecordEnvelope }>(url));
      if (item.status !== 'sealed' || item.resourceId !== row.resourceId ||
          item.version !== row.version || item.envelopeVersion !== 1) {
        throw new Error('STALE_RECORD');
      }
      const text = await recover(item, key);
      if (generation === this.generation) {
        this.text = text;
        this.busy = false;
        this.expire();
      }
    } catch {
      if (generation === this.generation) {
        this.clear();
        this.failed = true;
      }
    }
  }
}
