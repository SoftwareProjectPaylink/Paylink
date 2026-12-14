-- Up Migration
ALTER TABLE topups ADD COLUMN payment_ref text UNIQUE;
ALTER TABLE holds ADD COLUMN fee_amount numeric(14,2),
                  ADD COLUMN commission_amount numeric(14,2),
                  ADD COLUMN agent_wallet_id uuid REFERENCES wallets(id);

-- Down Migration
ALTER TABLE holds DROP COLUMN agent_wallet_id, DROP COLUMN commission_amount, DROP COLUMN fee_amount;
ALTER TABLE topups DROP COLUMN payment_ref;
