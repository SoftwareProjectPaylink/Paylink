-- Up Migration
CREATE TABLE notifications (
  id              UUID PRIMARY KEY,
  payment_reference TEXT REFERENCES payments(reference),
  user_id         UUID NOT NULL REFERENCES accounts(id),
  channel         TEXT NOT NULL CHECK (channel IN ('SMS', 'EMAIL', 'PUSH')),
  status          TEXT NOT NULL CHECK (status IN ('PENDING', 'SENT', 'FAILED', 'UNDELIVERED')),
  retry_count     INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  sent_at         TIMESTAMPTZ,
  message         TEXT NOT NULL CHECK (length(trim(message)) > 0),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX notifications_user_created_idx ON notifications (user_id, created_at);
CREATE INDEX notifications_payment_created_idx ON notifications (payment_reference, created_at);

-- Down Migration
DROP TABLE IF EXISTS notifications;
