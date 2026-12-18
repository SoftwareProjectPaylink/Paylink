-- Up Migration
CREATE TABLE payment_event_outbox (
  id BIGSERIAL PRIMARY KEY,
  payment_reference TEXT NOT NULL REFERENCES payments(reference),
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  available_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  claim_token UUID,
  published_at TIMESTAMPTZ,
  UNIQUE (payment_reference, event_type)
);
CREATE INDEX payment_event_outbox_pending ON payment_event_outbox (available_at, id)
  WHERE published_at IS NULL;

-- Down Migration
DROP TABLE payment_event_outbox;
