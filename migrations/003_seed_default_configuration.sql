-- Up Migration
-- ============================================================================
-- M1 seed: default configuration from the brief (section 5).
-- All ids are deterministic UUIDs (seed rows are looked up by id in tests and
-- by the DOWN section). Money values inside params are stored as JSON STRINGS,
-- never JSON numbers: pg hands JSONB to the app as parsed JavaScript, and a
-- JSON number would become a JS float. Strings go into decimal.js untouched.
-- ============================================================================

-- Default fee rules for billers
INSERT INTO fee_rules (id, biller_code, strategy, params) VALUES
  ('00000000-0000-4000-8000-000000000001', 'ELECTROCO', 'FIXED', '{"amount": "2.50"}'::jsonb),
  ('00000000-0000-4000-8000-000000000002', 'AQUACO', 'FIXED', '{"amount": "2.50"}'::jsonb),
  ('00000000-0000-4000-8000-000000000003', 'TOUPNET', 'PERCENTAGE', '{"rate": "0.015", "min": "1.00"}'::jsonb),
  ('00000000-0000-4000-8000-000000000004', 'NETCO', 'TIERED', '{"tiers": [{"max": "200.00", "fee": "2.00"}, {"min": "200.00", "fee": "4.00"}]}'::jsonb),
  ('00000000-0000-4000-8000-000000000005', 'PROMOBILLER', 'FIXED', '{"amount": "0.00"}'::jsonb);

-- Default app settings (admin-editable without redeploy)
INSERT INTO app_settings (key, value, updated_by) VALUES
  ('daily_limit_basic', '5000.00', 'system'),
  ('daily_limit_verified', '30000.00', 'system'),
  ('single_payment_min', '5.00', 'system'),
  ('single_payment_max', '10000.00', 'system'),
  ('commission_rate', '0.40', 'system'),
  ('biller_timeout_seconds', '10', 'system'),
  ('agent_commission_percent', '40', 'system');

-- Create system account for PayLink fee income
INSERT INTO accounts (id, type, full_name, phone, verification_level, status) VALUES
  ('00000000-0000-4000-8000-0000000000a1', 'system', 'PayLink System', '+0000000000', 'verified', 'active');

-- Create system wallet
INSERT INTO wallets (id, account_id, currency, created_at) VALUES
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000a1', 'EGP', NOW());

-- Set default promotion dates (active now, ends in 30 days for demo)
INSERT INTO fee_promotions (id, biller_code, starts_at, ends_at, active) VALUES
  ('00000000-0000-4000-8000-0000000000c1', 'ELECTROCO', NOW() - INTERVAL '30 days', NOW() + INTERVAL '30 days', true),
  ('00000000-0000-4000-8000-0000000000c2', 'AQUACO', NOW() - INTERVAL '30 days', NOW() + INTERVAL '30 days', true);

-- Down Migration
-- ============================================================================
-- Clean up in reverse order, respecting foreign keys
-- ============================================================================
DELETE FROM fee_promotions WHERE biller_code IN ('ELECTROCO', 'AQUACO');
DELETE FROM fee_rules WHERE biller_code IN ('PROMOBILLER', 'NETCO', 'TOUPNET', 'AQUACO', 'ELECTROCO');
DELETE FROM app_settings WHERE key IN ('daily_limit_basic', 'daily_limit_verified', 'single_payment_min', 'single_payment_max', 'commission_rate', 'biller_timeout_seconds', 'agent_commission_percent');
DELETE FROM wallets WHERE id = '00000000-0000-4000-8000-0000000000b1';
DELETE FROM accounts WHERE id = '00000000-0000-4000-8000-0000000000a1';
