-- Up Migration
ALTER TABLE ledger_entries DROP CONSTRAINT ledger_entries_entry_type_check;
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_entries_entry_type_check CHECK (entry_type IN
  ('TOPUP','HOLD','HOLD_RELEASE','CAPTURE','FEE_INCOME','COMMISSION','REFUND','ADJUSTMENT',
   'FEE_REVERSAL','COMMISSION_REVERSAL'));

-- Down Migration
-- Refuse rollback if reversal postings exist. Ledger history must remain immutable.
ALTER TABLE ledger_entries DROP CONSTRAINT ledger_entries_entry_type_check;
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_entries_entry_type_check CHECK (entry_type IN
  ('TOPUP','HOLD','HOLD_RELEASE','CAPTURE','FEE_INCOME','COMMISSION','REFUND','ADJUSTMENT'));
