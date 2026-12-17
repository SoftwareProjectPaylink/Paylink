-- Up Migration
ALTER TABLE account_blocks ADD COLUMN blocked_until TIMESTAMPTZ;

INSERT INTO app_settings (key,value,updated_by) VALUES
  ('velocity_max_payments','5','system'),
  ('velocity_window_seconds','60','system'),
  ('velocity_block_minutes','10','system')
ON CONFLICT (key) DO NOTHING;

-- Down Migration
DELETE FROM app_settings
WHERE key IN ('velocity_max_payments','velocity_window_seconds','velocity_block_minutes');
ALTER TABLE account_blocks DROP COLUMN blocked_until;
