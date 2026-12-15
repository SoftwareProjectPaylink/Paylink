-- Up Migration
-- ============================================================================
-- M4: Biller Catalog (billers and services)
-- Deviations from docs/design/erd.mmd:
--   1. UUID primary keys (matching 002/003/006, ActorGuard and ParseUUIDPipe)
--      instead of bigint.
--   2. Explicit billers.code (unique, uppercase) and services.requires_inquiry
--      (boolean) to match M2 CatalogQueryPort directly.
-- ============================================================================

CREATE TABLE billers (
  id                UUID PRIMARY KEY,
  code              TEXT NOT NULL UNIQUE CHECK (code = UPPER(code) AND length(trim(code)) > 0),
  name              TEXT NOT NULL UNIQUE CHECK (length(trim(name)) > 0),
  integration_style TEXT NOT NULL CHECK (integration_style IN ('REST', 'SOAP', 'ASYNC_CALLBACK', 'BATCH_CSV')),
  is_active         BOOLEAN NOT NULL DEFAULT true,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX billers_active_idx ON billers (is_active);

CREATE TABLE services (
  id               UUID PRIMARY KEY,
  biller_id        UUID NOT NULL REFERENCES billers(id) ON DELETE CASCADE,
  name             TEXT NOT NULL CHECK (length(trim(name)) > 0),
  bill_type        TEXT NOT NULL CHECK (bill_type IN ('ELECTRICITY', 'WATER', 'MOBILE', 'INTERNET')),
  input_rules      TEXT NOT NULL CHECK (length(trim(input_rules)) > 0),
  requires_inquiry BOOLEAN NOT NULL,
  min_amount       NUMERIC(18,2) NOT NULL CHECK (min_amount >= 0),
  max_amount       NUMERIC(18,2) NOT NULL CHECK (max_amount >= min_amount),
  is_active        BOOLEAN NOT NULL DEFAULT true,
  UNIQUE (biller_id, name)
);

CREATE INDEX services_biller_id_idx ON services (biller_id);
CREATE INDEX services_active_idx ON services (is_active);

-- Down Migration
DROP TABLE IF EXISTS services;
DROP TABLE IF EXISTS billers;
