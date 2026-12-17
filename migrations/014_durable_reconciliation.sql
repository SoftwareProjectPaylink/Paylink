-- Up Migration
ALTER TABLE settlement_files
  ADD COLUMN csv_content TEXT,
  ADD COLUMN complete BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN reconciliation_plan JSONB;

-- An authoritative close for one biller and business date has a single identity.
CREATE UNIQUE INDEX settlement_files_complete_day_idx
  ON settlement_files (biller_id, settlement_date) WHERE complete;

ALTER TABLE reconciliation_records
  ADD COLUMN reported_reference TEXT,
  ADD COLUMN biller_reference TEXT,
  ADD COLUMN amount NUMERIC(18,2),
  ADD COLUMN biller_status TEXT,
  ADD COLUMN row_number INTEGER;

-- Down Migration
ALTER TABLE reconciliation_records DROP COLUMN row_number, DROP COLUMN biller_status,
  DROP COLUMN amount, DROP COLUMN biller_reference, DROP COLUMN reported_reference;
DROP INDEX settlement_files_complete_day_idx;
ALTER TABLE settlement_files DROP COLUMN reconciliation_plan, DROP COLUMN complete, DROP COLUMN csv_content;
