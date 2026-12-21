-- Isolated PostgreSQL migration for R39-F58 (sentinel-workflow-designer)
CREATE TABLE IF NOT EXISTS prod_r39_f58_sentinel_workflow_designer (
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

CREATE INDEX IF NOT EXISTS idx_prod_r39_f58_sentinel_workflow_designer_tenant_updated
  ON prod_r39_f58_sentinel_workflow_designer (tenant_id, updated_at DESC);
