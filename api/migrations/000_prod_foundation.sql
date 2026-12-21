CREATE TABLE IF NOT EXISTS prod_replays (
  tenant_id text NOT NULL, collection text NOT NULL, key_hash text NOT NULL,
  fingerprint text NOT NULL, response jsonb, expires_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, collection, key_hash)
);
CREATE INDEX IF NOT EXISTS prod_replays_expiry ON prod_replays (expires_at);
CREATE TABLE IF NOT EXISTS prod_windows (
  tenant_id text NOT NULL, kind text NOT NULL, expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS prod_window_scope ON prod_windows (tenant_id,kind,expires_at);
CREATE INDEX IF NOT EXISTS prod_window_expiry ON prod_windows (expires_at);
-- An event and its billing unit are one immutable ledger entry. Only delivery metadata changes.
CREATE TABLE IF NOT EXISTS prod_events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id uuid UNIQUE NOT NULL, tenant_id text NOT NULL, feature_id text NOT NULL, actor_id text NOT NULL,
  units integer NOT NULL CHECK (units > 0), event jsonb NOT NULL, snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), delivered_at timestamptz,
  attempts integer NOT NULL DEFAULT 0, next_attempt timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS prod_events_page ON prod_events (tenant_id,feature_id,seq);
CREATE INDEX IF NOT EXISTS prod_pending ON prod_events (next_attempt,seq) WHERE delivered_at IS NULL;
