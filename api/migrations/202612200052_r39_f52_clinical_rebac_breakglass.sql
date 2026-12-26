-- Isolated PostgreSQL migration for R39-F52 (clinical-rebac-breakglass)
CREATE TABLE IF NOT EXISTS prod_r39_f52_clinical_rebac_breakglass (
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

CREATE INDEX IF NOT EXISTS idx_prod_r39_f52_clinical_rebac_breakglass_tenant_updated
  ON prod_r39_f52_clinical_rebac_breakglass (tenant_id, updated_at DESC);
