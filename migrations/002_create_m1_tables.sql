-- Up Migration
-- ============================================================================
-- M1: Accounts and Wallet (Money Core) Tables
-- ============================================================================

-- 1. ACCOUNTS
CREATE TABLE accounts (
  id              UUID PRIMARY KEY,
  type            TEXT NOT NULL CHECK (type IN ('customer', 'agent', 'support', 'admin', 'system')),
  full_name       TEXT NOT NULL,
  phone           TEXT NOT NULL UNIQUE,
  verification_level TEXT NOT NULL CHECK (verification_level IN ('basic', 'verified')),
  status          TEXT NOT NULL CHECK (status IN ('active', 'blocked')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. WALLETS (Lock anchor only - no balance storage)
CREATE TABLE wallets (
  id              UUID PRIMARY KEY,
  account_id      UUID NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  currency        TEXT NOT NULL DEFAULT 'EGP',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. LEDGER_ENTRIES (Append-only money movement log)
CREATE TABLE ledger_entries (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  wallet_id       UUID NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  bucket          TEXT NOT NULL CHECK (bucket IN ('AVAILABLE', 'HELD')),
  entry_type      TEXT NOT NULL CHECK (entry_type IN ('TOPUP', 'HOLD', 'HOLD_RELEASE', 'CAPTURE', 'FEE_INCOME', 'COMMISSION', 'REFUND', 'ADJUSTMENT')),
  amount          NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  payment_ref     TEXT,
  created_by      TEXT NOT NULL,
  reason          TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Idempotency constraint: the same (wallet_id, payment_ref, entry_type,
  -- bucket) row cannot be inserted twice. bucket is part of the key so a hold
  -- can be its REQUIRED pair of rows: -x on AVAILABLE and +x on HELD.
  UNIQUE (wallet_id, payment_ref, entry_type, bucket)
);

-- Indexes for ledger_entries
CREATE INDEX ledger_entries_wallet_id_idx ON ledger_entries (wallet_id);
CREATE INDEX ledger_entries_created_at_idx ON ledger_entries (created_at);

-- Trigger to forbid UPDATE and DELETE on ledger_entries (append-only)
CREATE FUNCTION ledger_entries_block_mutation() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ledger_entries is append-only: % not allowed', TG_OP;
  RETURN NULL;
END;
$$;

CREATE TRIGGER ledger_entries_append_only
  BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION ledger_entries_block_mutation();

-- 4. HOLDS (Track active/released holds)
CREATE TABLE holds (
  id              UUID PRIMARY KEY,
  wallet_id       UUID NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  payment_ref     TEXT NOT NULL UNIQUE,
  amount          NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  status          TEXT NOT NULL CHECK (status IN ('ACTIVE', 'CAPTURED', 'RELEASED')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at       TIMESTAMPTZ
);

CREATE INDEX holds_wallet_id_idx ON holds (wallet_id);
CREATE INDEX holds_status_idx ON holds (status);

-- 5. TOPUPS (Wallet funding)
CREATE TABLE topups (
  id              UUID PRIMARY KEY,
  wallet_id       UUID NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  method          TEXT NOT NULL CHECK (method IN ('CARD', 'AGENT_CASH')),
  amount          NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  agent_id        UUID REFERENCES wallets(id) ON DELETE SET NULL,
  status          TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'failed', 'cancelled')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX topups_wallet_id_idx ON topups (wallet_id);
CREATE INDEX topups_status_idx ON topups (status);

-- 6. ACCOUNT_BLOCKS (Account suspension/rejection)
CREATE TABLE account_blocks (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id      UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  blocked_by      TEXT NOT NULL,
  reason          TEXT NOT NULL,
  blocked_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  unblocked_at    TIMESTAMPTZ
);

CREATE INDEX account_blocks_account_id_idx ON account_blocks (account_id);

-- 7. FEE_RULES (Fee calculation configuration)
CREATE TABLE fee_rules (
  id              UUID PRIMARY KEY,
  biller_code     TEXT NOT NULL UNIQUE,
  strategy        TEXT NOT NULL CHECK (strategy IN ('FIXED', 'PERCENTAGE', 'TIERED')),
  params          JSONB NOT NULL,
  active          BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE INDEX fee_rules_biller_code_idx ON fee_rules (biller_code);
CREATE INDEX fee_rules_active_idx ON fee_rules (active);

-- 8. FEE_PROMOTIONS (Promotional fee waivers)
CREATE TABLE fee_promotions (
  id              UUID PRIMARY KEY,
  biller_code     TEXT NOT NULL UNIQUE,
  starts_at       TIMESTAMPTZ NOT NULL,
  ends_at         TIMESTAMPTZ NOT NULL,
  active          BOOLEAN NOT NULL DEFAULT TRUE
);

-- 9. APP_SETTINGS (Admin-editable configuration)
CREATE TABLE app_settings (
  key             TEXT PRIMARY KEY,
  value           TEXT NOT NULL,
  updated_by      TEXT NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX app_settings_updated_at_idx ON app_settings (updated_at);

-- 10. COMMISSIONS (Agent commission tracking)
CREATE TABLE commissions (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  payment_ref     TEXT NOT NULL UNIQUE,
  agent_wallet_id UUID NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  fee_amount      NUMERIC(14,2) NOT NULL CHECK (fee_amount > 0),
  commission_amount NUMERIC(14,2) NOT NULL CHECK (commission_amount > 0),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX commissions_payment_ref_idx ON commissions (payment_ref);
CREATE INDEX commissions_agent_wallet_id_idx ON commissions (agent_wallet_id);

-- ============================================================================
-- Down Migration
-- ============================================================================
DROP TABLE IF EXISTS commissions CASCADE;
DROP TABLE IF EXISTS app_settings CASCADE;
DROP TABLE IF EXISTS fee_promotions CASCADE;
DROP TABLE IF EXISTS fee_rules CASCADE;
DROP TABLE IF EXISTS account_blocks CASCADE;
DROP TABLE IF EXISTS topups CASCADE;
DROP TABLE IF EXISTS holds CASCADE;
DROP TRIGGER IF EXISTS ledger_entries_append_only ON ledger_entries;
DROP FUNCTION IF EXISTS ledger_entries_block_mutation();
DROP TABLE IF EXISTS ledger_entries CASCADE;
DROP TABLE IF EXISTS wallets CASCADE;
DROP TABLE IF EXISTS accounts CASCADE;