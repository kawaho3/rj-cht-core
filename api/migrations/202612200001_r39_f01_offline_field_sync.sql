-- Isolated PostgreSQL migration for R39-F01 (offline-field-sync)
CREATE TABLE IF NOT EXISTS prod_r39_f01_offline_field_sync (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ NULL,
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_prod_r39_f01_offline_field_sync_tenant_updated
  ON prod_r39_f01_offline_field_sync (tenant_id, updated_at DESC);
