-- Up Migration
CREATE TABLE payments (
  idempotency_key TEXT NOT NULL,
  reference TEXT NOT NULL UNIQUE,
  account_id UUID NOT NULL REFERENCES accounts(id),
  wallet_id UUID NOT NULL REFERENCES wallets(id),
  agent_wallet_id UUID REFERENCES wallets(id),
  biller_code TEXT NOT NULL,
  customer_reference TEXT NOT NULL,
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  fee NUMERIC(14,2) NOT NULL CHECK (fee >= 0),
  total NUMERIC(14,2) NOT NULL CHECK (total > 0),
  state TEXT NOT NULL CHECK (state IN
    ('Initiated','FundsHeld','Rejected','SentToBiller','Completed','Failed','Unknown','Refunded')),
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (account_id, idempotency_key),
  CHECK (total = amount + fee)
);

CREATE INDEX payments_account_created_idx ON payments (account_id, created_at);
CREATE INDEX payments_account_state_created_idx ON payments (account_id, state, created_at);

CREATE TABLE payment_transitions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  payment_reference TEXT NOT NULL REFERENCES payments(reference),
  from_state TEXT,
  to_state TEXT NOT NULL CHECK (to_state IN
    ('Initiated','FundsHeld','Rejected','SentToBiller','Completed','Failed','Unknown','Refunded')),
  event TEXT NOT NULL,
  reason TEXT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX payment_transitions_reference_idx ON payment_transitions
  (payment_reference, occurred_at, id);

CREATE TABLE payment_refund_requests (
  payment_reference TEXT PRIMARY KEY REFERENCES payments(reference),
  requested_by UUID NOT NULL REFERENCES accounts(id),
  request_reason TEXT NOT NULL CHECK (length(trim(request_reason)) > 0),
  status TEXT NOT NULL CHECK (status IN ('PENDING','APPROVED')),
  approved_by UUID REFERENCES accounts(id),
  approval_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK ((status = 'PENDING' AND approved_by IS NULL AND approval_reason IS NULL) OR
         (status = 'APPROVED' AND approved_by IS NOT NULL AND approval_reason IS NOT NULL))
);

-- Down Migration
DROP TABLE IF EXISTS payment_refund_requests;
DROP TABLE IF EXISTS payment_transitions;
DROP TABLE IF EXISTS payments;
