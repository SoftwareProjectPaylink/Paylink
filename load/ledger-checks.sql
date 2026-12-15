-- Full-database post-run exceptions. Valid multi-leg payments share references.
WITH balances AS (
  SELECT wallet_id,
    SUM(CASE
      WHEN entry_type IN ('HOLD','FEE_REVERSAL','COMMISSION_REVERSAL') THEN -amount
      ELSE amount
    END) AS available
  FROM ledger_entries
  WHERE bucket='AVAILABLE'
  GROUP BY wallet_id
), duplicates AS (
  SELECT wallet_id,payment_ref,entry_type,bucket,count(*) AS copies
  FROM ledger_entries
  WHERE payment_ref IS NOT NULL
  GROUP BY wallet_id,payment_ref,entry_type,bucket
  HAVING count(*)>1
), captures AS (
  SELECT payment_ref,count(*) AS copies
  FROM ledger_entries
  WHERE entry_type='CAPTURE' AND payment_ref IS NOT NULL
  GROUP BY payment_ref
  HAVING count(*)>1
)
SELECT 'NEGATIVE_AVAILABLE' AS violation,wallet_id::text AS wallet_id,
       NULL::text AS payment_ref,NULL::text AS entry_type,NULL::text AS bucket,
       available::text AS detail
FROM balances WHERE available<0
UNION ALL
SELECT 'DUPLICATE_OPERATION_LEG',wallet_id::text,payment_ref,entry_type,bucket,copies::text
FROM duplicates
UNION ALL
SELECT 'DUPLICATE_CAPTURE',NULL::text,payment_ref,'CAPTURE','HELD',copies::text
FROM captures;
