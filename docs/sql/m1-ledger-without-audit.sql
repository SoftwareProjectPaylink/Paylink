-- Read-only M1 exception report. A healthy application-written ledger returns zero rows.
-- New operations carry exact ledger IDs. Historical records without that field
-- use payment reference, operation action and the owning/payer wallet together.
SELECT l.id::text AS id, l.wallet_id, l.payment_ref, l.entry_type, l.bucket,
       l.amount::text AS amount, l.created_at
FROM ledger_entries l
LEFT JOIN holds h ON h.payment_ref = l.payment_ref
WHERE NOT EXISTS (
  SELECT 1
  FROM audit_log a
  WHERE a.entity_type = 'wallet'
    AND a.entity_id = CASE
      WHEN l.entry_type IN ('FEE_INCOME','COMMISSION','FEE_REVERSAL','COMMISSION_REVERSAL')
        THEN h.wallet_id::text
      ELSE l.wallet_id::text
    END
    AND a.metadata->>'paymentRef' = l.payment_ref
    AND CASE l.entry_type
      WHEN 'TOPUP' THEN a.action = 'wallet.topup'
      WHEN 'ADJUSTMENT' THEN a.action = 'wallet.credit'
      WHEN 'HOLD' THEN a.action = 'wallet.hold'
      WHEN 'HOLD_RELEASE' THEN a.action IN ('wallet.release','wallet.refund')
      WHEN 'CAPTURE' THEN a.action = 'wallet.capture'
      WHEN 'FEE_INCOME' THEN a.action = 'wallet.capture'
      WHEN 'COMMISSION' THEN a.action = 'wallet.capture'
      WHEN 'REFUND' THEN a.action = 'wallet.refund'
      WHEN 'FEE_REVERSAL' THEN a.action = 'wallet.refund'
      WHEN 'COMMISSION_REVERSAL' THEN a.action = 'wallet.refund'
      ELSE false
    END
    AND (
      (jsonb_typeof(a.metadata->'ledgerEntryIds') = 'array' AND (a.metadata->'ledgerEntryIds') ? l.id::text)
      OR NOT (a.metadata ? 'ledgerEntryIds')
    )
    AND btrim(a.actor) <> ''
    AND btrim(a.reason) <> ''
    AND a.occurred_at IS NOT NULL
    AND isfinite(a.occurred_at)
)
ORDER BY l.id;
