import { CommonModule } from '@angular/common';
import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';

@Component({
  selector: 'mm-prod-r39-f58-workspace',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <section class="prod-feature-workspace" data-feature="R39-F58">
      <h2>R39-F58 — Visual No-Code Sentinel Workflow Designer (R03)</h2>
      <p>Endpoint: <code>/api/v2/prod/sentinel-workflow-designer</code></p>
      <div class="controls">
        <input type="password" [(ngModel)]="bearerToken" placeholder="Bearer token" />
        <input type="text" [(ngModel)]="resourceId" placeholder="Resource ID" />
        <input type="number" [(ngModel)]="expectedVersion" min="1" />
      </div>
      <textarea [(ngModel)]="payloadText" rows="6"></textarea>
      <div class="actions">
        <button type="button" (click)="listRecords()">List</button>
        <button type="button" (click)="getRecord()">Get</button>
        <button type="button" (click)="createRecord()">Create</button>
        <button type="button" (click)="updateRecord()">Update</button>
        <button type="button" (click)="deleteRecord()">Delete</button>
        <button type="button" (click)="loadLedger()">Ledger</button>
      </div>
      <pre>{{ outputText }}</pre>
    </section>
  `,
})
export class ProdFeatureF58Component {
  readonly featureId = 'R39-F58';
  readonly endpoint = '/api/v2/prod/sentinel-workflow-designer';
  bearerToken = '';
  resourceId = '';
  expectedVersion = 1;
  payloadText = `{
  "workflowName": "anc-high-risk-escalation",
  "nodes": [
    "intake",
    "imci_check",
    "supervisor_alert"
  ],
  "edges": [
    {
      "from": "intake",
      "to": "imci_check"
    },
    {
      "from": "imci_check",
      "to": "supervisor_alert"
    }
  ],
  "setupMinutes": 25
}`;
  outputText = '';

  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.bearerToken) {
      h.Authorization = `Bearer ${this.bearerToken}`;
    }
    return h;
  }

  async listRecords(): Promise<void> {
    const res = await fetch(this.endpoint, { headers: this.headers() });
    this.outputText = JSON.stringify(await res.json(), null, 2);
  }

  async getRecord(): Promise<void> {
    const res = await fetch(`${this.endpoint}/${this.resourceId}`, { headers: this.headers() });
    this.outputText = JSON.stringify(await res.json(), null, 2);
  }

  async createRecord(): Promise<void> {
    const res = await fetch(this.endpoint, {
      method: 'POST',
      headers: { ...this.headers(), 'Idempotency-Key': `${this.featureId}-${Date.now()}` },
      body: this.payloadText,
    });
    this.outputText = JSON.stringify(await res.json(), null, 2);
  }

  async updateRecord(): Promise<void> {
    const res = await fetch(`${this.endpoint}/${this.resourceId}`, {
      method: 'PUT',
      headers: this.headers(),
      body: JSON.stringify({ expectedVersion: this.expectedVersion, status: 'verified' }),
    });
    this.outputText = JSON.stringify(await res.json(), null, 2);
  }

  async deleteRecord(): Promise<void> {
    const res = await fetch(`${this.endpoint}/${this.resourceId}`, {
      method: 'DELETE',
      headers: this.headers(),
    });
    this.outputText = JSON.stringify(await res.json(), null, 2);
  }

  async loadLedger(): Promise<void> {
    const res = await fetch(`${this.endpoint}/ledger`, { headers: this.headers() });
    this.outputText = JSON.stringify(await res.json(), null, 2);
  }
}
