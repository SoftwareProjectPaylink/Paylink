-- Up Migration
INSERT INTO billers (id, code, name, integration_style, is_active)
VALUES
  ('10000000-0000-4000-8000-000000000001', 'ELECTROCO', 'ElectroCo', 'REST', true),
  ('10000000-0000-4000-8000-000000000002', 'AQUACO', 'AquaCo', 'SOAP', true),
  ('10000000-0000-4000-8000-000000000003', 'TOPUPNET', 'TopUpNet', 'ASYNC_CALLBACK', true),
  ('10000000-0000-4000-8000-000000000004', 'NETCO', 'NetCo', 'BATCH_CSV', true)
ON CONFLICT (code) DO NOTHING;

INSERT INTO services
  (id, biller_id, name, bill_type, input_rules, requires_inquiry, min_amount, max_amount, is_active)
VALUES
  (
    '20000000-0000-4000-8000-000000000001',
    (SELECT id FROM billers WHERE code = 'ELECTROCO'),
    'Electricity',
    'ELECTRICITY',
    '[{"name":"meterNumber","required":true}]',
    true,
    5.00,
    10000.00,
    true
  ),
  (
    '20000000-0000-4000-8000-000000000002',
    (SELECT id FROM billers WHERE code = 'AQUACO'),
    'Water',
    'WATER',
    '[{"name":"meterNumber","required":true}]',
    true,
    5.00,
    10000.00,
    true
  ),
  (
    '20000000-0000-4000-8000-000000000003',
    (SELECT id FROM billers WHERE code = 'TOPUPNET'),
    'Mobile Top-Up',
    'MOBILE',
    '[{"name":"phoneNumber","required":true}]',
    false,
    5.00,
    10000.00,
    true
  ),
  (
    '20000000-0000-4000-8000-000000000004',
    (SELECT id FROM billers WHERE code = 'NETCO'),
    'Internet',
    'INTERNET',
    '[{"name":"subscriberNumber","required":true}]',
    false,
    5.00,
    10000.00,
    true
  )
ON CONFLICT (biller_id, name) DO NOTHING;

-- Down Migration
DELETE FROM services
WHERE id IN (
  '20000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000002',
  '20000000-0000-4000-8000-000000000003',
  '20000000-0000-4000-8000-000000000004'
);

DELETE FROM billers
WHERE id IN (
  '10000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000002',
  '10000000-0000-4000-8000-000000000003',
  '10000000-0000-4000-8000-000000000004'
);
