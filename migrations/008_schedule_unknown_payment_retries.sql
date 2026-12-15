-- Up Migration
ALTER TABLE payments
  ADD COLUMN unknown_since TIMESTAMPTZ,
  ADD COLUMN unknown_retry_count INTEGER NOT NULL DEFAULT 0
    CHECK (unknown_retry_count >= 0),
  ADD COLUMN unknown_retry_at TIMESTAMPTZ,
  ADD COLUMN unknown_retry_lease_until TIMESTAMPTZ;

UPDATE payments
SET unknown_since=updated_at,
    unknown_retry_at=clock_timestamp()
WHERE state='Unknown';

CREATE INDEX payments_unknown_retry_due_idx
  ON payments (unknown_retry_at)
  WHERE state = 'Unknown' AND unknown_retry_at IS NOT NULL;

-- Down Migration
DROP INDEX IF EXISTS payments_unknown_retry_due_idx;
ALTER TABLE payments
  DROP COLUMN IF EXISTS unknown_retry_lease_until,
  DROP COLUMN IF EXISTS unknown_retry_at,
  DROP COLUMN IF EXISTS unknown_retry_count,
  DROP COLUMN IF EXISTS unknown_since;
