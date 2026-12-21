-- Isolated PostgreSQL migration for R39-F67 (epidemic-early-warning)
CREATE TABLE IF NOT EXISTS prod_r39_f67_epidemic_early_warning (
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

CREATE INDEX IF NOT EXISTS idx_prod_r39_f67_epidemic_early_warning_tenant_updated
  ON prod_r39_f67_epidemic_early_warning (tenant_id, updated_at DESC);
