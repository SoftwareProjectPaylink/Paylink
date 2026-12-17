-- Up Migration
CREATE TABLE settlement_files (
  id              UUID PRIMARY KEY,
  biller_id       UUID NOT NULL REFERENCES billers(id),
  file_name       TEXT NOT NULL UNIQUE CHECK (length(trim(file_name)) > 0),
  settlement_date DATE NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('RECEIVED', 'PROCESSED')),
  received_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX settlement_files_biller_created_idx ON settlement_files (biller_id, created_at);

CREATE TABLE reconciliation_records (
  id                  UUID PRIMARY KEY,
  settlement_file_id  UUID NOT NULL REFERENCES settlement_files(id) ON DELETE CASCADE,
  payment_reference   TEXT REFERENCES payments(reference),
  result              TEXT NOT NULL CHECK (result IN ('MATCH', 'MISMATCH')),
  notes               TEXT NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX reconciliation_records_file_idx ON reconciliation_records (settlement_file_id);

-- Down Migration
DROP TABLE IF EXISTS reconciliation_records;
DROP TABLE IF EXISTS settlement_files;
