-- Up Migration
ALTER TABLE accounts ADD COLUMN password_hash TEXT;

CREATE TABLE topupnet_callback_results (
  payment_reference TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('success','failed','PROCESSING')),
  result_payload JSONB,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

-- Down Migration
DROP TABLE IF EXISTS topupnet_callback_results;
ALTER TABLE accounts DROP COLUMN password_hash;
