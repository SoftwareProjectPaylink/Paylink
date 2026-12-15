-- Up Migration
CREATE TABLE agent_payment_confirmations (
  id UUID PRIMARY KEY,
  agent_account_id UUID NOT NULL REFERENCES accounts(id),
  customer_account_id UUID NOT NULL REFERENCES accounts(id),
  biller_code TEXT NOT NULL,
  customer_reference TEXT NOT NULL,
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  idempotency_key TEXT NOT NULL,
  code_salt TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX agent_payment_confirmations_agent_expiry_idx
  ON agent_payment_confirmations (agent_account_id, expires_at);

-- Down Migration
DROP TABLE IF EXISTS agent_payment_confirmations;
