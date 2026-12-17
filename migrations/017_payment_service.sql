-- Up Migration
ALTER TABLE payments ADD COLUMN service_id uuid REFERENCES services(id);
ALTER TABLE agent_payment_confirmations ADD COLUMN service_id uuid REFERENCES services(id);
CREATE INDEX payments_interrupted_idx ON payments(updated_at) WHERE state IN ('Initiated','FundsHeld','SentToBiller');
-- Down Migration
DROP INDEX payments_interrupted_idx;
ALTER TABLE agent_payment_confirmations DROP COLUMN service_id;
ALTER TABLE payments DROP COLUMN service_id;
