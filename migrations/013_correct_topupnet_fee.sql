-- Up Migration
UPDATE fee_rules SET biller_code='TOPUPNET' WHERE biller_code='TOUPNET'
  AND NOT EXISTS (SELECT 1 FROM fee_rules WHERE biller_code='TOPUPNET');

-- Down Migration
UPDATE fee_rules SET biller_code='TOUPNET' WHERE biller_code='TOPUPNET'
  AND id='00000000-0000-4000-8000-000000000003'
  AND NOT EXISTS (SELECT 1 FROM fee_rules WHERE biller_code='TOUPNET');
