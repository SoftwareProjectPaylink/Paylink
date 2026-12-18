# M1 Data Model Design Critique

## Overview

This document critically examines the M1 "Money Core" data model design, focusing on the performance, correctness, and scalability implications of the chosen architecture.

---

## 1. Ledger Balance Computation Performance

### The Concern

The design stores only the ledger entries, computing balances as `SUM(amount)` grouped by bucket:

```sql
-- Current approach - computed on each read
SELECT SUM(amount) FILTER (WHERE bucket = 'AVAILABLE') AS available,
       SUM(amount) FILTER (WHERE bucket = 'HELD') AS held
FROM ledger_entries
WHERE wallet_id = $wallet_id;
```

At 100 payments/second, this means ~8,640,000 rows read per day. The cumulative sum grows with each new entry.

### Analysis

**Pros:**
- **Correctness**: Balance is always consistent with the ledger (no drift, no race conditions)
- **Audit trail**: Every change is recorded; balance can be reconstructed from history
- **Idempotency**: Unique constraint prevents duplicate entries

**Cons:**
- **O(n) reads**: Balance queries scan growing tables
- **Index usage**: Works well with indexes but still scales linearly with wallet history
- **Hot wallet contention**: High-frequency wallets could have performance issues

### Compliant Mitigations

A previous revision of this document recommended adding balance columns to
`wallets`. **That recommendation is withdrawn**: it contradicts the M1 design
decision that `wallets` is only a `SELECT ... FOR UPDATE` lock anchor and never
stores a balance (see ADR 0003 and CLAUDE.local.md). Storing balances there
would create a second source of truth that can drift from the append-only
ledger — the exact class of money bug the ledger design exists to prevent.

The mitigations below keep "balance computed from ledger" intact (FR-5):

1. **Covering index for the balance query.** The hot read path becomes an
   index-only scan instead of a table scan:

```sql
CREATE INDEX ledger_entries_wallet_bucket_created_idx
  ON ledger_entries (wallet_id, bucket, created_at DESC);
```

   `SUM(...) FILTER (WHERE bucket = ...)` grouped per wallet is then served
   entirely from the index.

2. **Materialized view** for dashboard/admin reads (FR-28 daily totals), with
   `REFRESH MATERIALIZED VIEW CONCURRENTLY` on a schedule. Read models may be
   derived from the ledger; the ledger itself stays the only write model.

```sql
CREATE MATERIALIZED VIEW wallet_balances AS
SELECT wallet_id,
       SUM(amount) FILTER (WHERE bucket = 'AVAILABLE') AS available,
       SUM(amount) FILTER (WHERE bucket = 'HELD') AS held
FROM ledger_entries
GROUP BY wallet_id;

CREATE UNIQUE INDEX ON wallet_balances (wallet_id);
```

3. **Partition `ledger_entries`** by `created_at` (monthly) once the table is
   large, to bound the scan scope per query and make archival cheap.

4. **Bound the read inside money operations.** Payment-time checks do not need
   the whole history: the daily-limit query is `SUM` over `created_at >=
   date_trunc('day', now())` only, and the funds check can use the running
   total from the most recent snapshot if one is introduced later. The
   wallet-level `FOR UPDATE` lock serializes writers, so a short scan under
   lock is safe, just not unbounded.

### Recommendation

Keep balances computed from the ledger (hard rule). For Phase 2 add the
covering index above (trivial, no design change), and the materialized view
only if measured read latency demands it — measure first, at the 100
payments/s load test, before adding any derived store.

---

## 2. Ledger Entries ID Type

### The Decision

Using `BIGINT GENERATED ALWAYS AS IDENTITY` as PK.

### Analysis

**Pros:**
- Sequential IDs, excellent for inserts (no index fragmentation)
- 64-bit range sufficient for billions of rows
- Monotonically increasing supports time-range queries

**Cons:**
- Index bloat over time
- Cold storage access slower for historical data

### Recommendation

Consider partitioning by `created_at` date. This allows:
- Dropping old partitions efficiently
- Faster queries for recent transactions
- Better maintenance (vacuum, reindex) isolation

---

## 3. Account Blocks Table Design

### The Design

Separate table for blocks, with `unblocked_at` nullable for open blocks.

### Analysis

**Pros:**
- History preserved (can see when/why account was blocked and unblocked)
- Supports multiple blocks per account
- Clean audit trail

**Cons:**
- Query complexity to check current block status
- Need to check `unblocked_at IS NULL` or `unblocked_at > NOW()`

### Recommendation

Add an index on `(account_id, unblocked_at)` or consider a `status` enum in accounts table for fast lookup.

---

## 4. Agent ID in TopUps

### The Design

`agent_id UUID REFERENCES wallets(id)` - references a wallet, not an account.

### Analysis

**Pros:**
- Consistent with commission calculation (commissions reference agent_wallet_id)
- Single wallet can track multiple topups

**Cons:**
- Agent can have multiple wallets (one per currency?)
- No direct link to agent account for history/audit

### Recommendation

Accept this design. The wallet serves as the agent's payment destination, and the link to agent is through `wallet.account_id`.

---

## 5. Payment Ref Constraints

### Analysis

UNIQUE constraints on `payment_ref` in:
- `ledger_entries` (part of composite: wallet_id, payment_ref, entry_type, bucket)
- `holds` (standalone)
- `commissions` (standalone)

**Benefit**: Idempotency guarantee - same payment cannot be recorded twice.

**Risk**: Need to ensure payment_ref is globally unique or scoped appropriately.

**Note**: `bucket` is part of the `ledger_entries` composite key because a
hold is TWO rows (AVAILABLE debit + HELD credit) sharing one
`(wallet_id, payment_ref, entry_type)`; without `bucket` in the key the
database would reject the second row of every hold.

---

## 6. Fee Promotions vs Fee Rules

### The Design

Separate tables for fee rules (strategy-based) and promotions (time-based waivers).

### Analysis

**Pros:**
- Clean separation of concerns
- Promotions don't modify fee calculation logic
- Easy to query active promotions

**Cons:**
- Two queries needed to check if fee applies
- No explicit linking between rule and promotion

### Recommendation

Add `biller_code` as foreign key relationship indicator. Consider a single table with `is_promotion` flag if consolidation makes sense.

---

## 7. Account Types and Verification Levels

### The Design

CHECK constraints on `type` and `verification_level` in accounts table.

### Analysis

**Pros:**
- Data integrity at DB level
- Easy to extend with new types

**Cons:**
- Schema change required to add new types
- Not easily configurable

### Recommendation

These are stable business concepts unlikely to change frequently. The CHECK constraint approach is appropriate.

---

## Potential Race Conditions

### P6 measured concurrency evidence (2026-12-15)

The real PostgreSQL test uses N separate connections synchronized before
the production hold call. With 10.01 EGP per hold and (N, K) fixtures of
(2, 1), (20, 7) and (100, 37), the wallet lock accepted exactly K calls
and rejected N-K with InsufficientFundsError. Available balance ended at
0.00 in each case, and every committed AVAILABLE ledger prefix stayed
non-negative. Raw ledger sums, hold pairs, audit counts and duplicate-key
checks passed. Simultaneous requests sharing a reference returned one
original result with two ledger legs and one hold audit.

The test-only naive read-then-write baseline forces all balance checks
to finish before writes. It accepted every request and ended at -10.01,
-130.13 and -630.63 EGP respectively. The negative-control assertions make
that race reproducible while the production assertions enforce correctness.

One local run measured locked batch times of 13, 80 and 384 ms.
The separate 100 payments/s for one minute target remains unmeasured
by these short synthetic batches. Increasing the connection pool
cannot remove serialization on one wallet. It can increase the number
of sessions waiting for its lock. Compare hot-wallet queue time,
pool wait time and ledger-scan latency in the later load test.

The decision and ten-line comparison of READ COMMITTED with row locks,
SERIALIZABLE with retry and atomic conditional updates are recorded in
[ADR 3](adr/archive/0003-data-ownership-v1-superseded.md#hard-case-4-evidence-p6-2026-12-15).
An atomic balance update would introduce stored money state and require
a design change. All writers must retain the wallet lock protocol.
M2 must map InsufficientFundsError to Rejected through its payment lifecycle.

### Concurrent Payments (Hard Case #4)

The design relies on `SELECT ... FOR UPDATE` on the wallets table as the lock anchor:

```sql
BEGIN;
SELECT id FROM wallets WHERE id = $wallet_id FOR UPDATE;
-- Sum the ledger within the transaction, check funds, insert entries.
COMMIT;
```

The lock is taken on the wallet row only (it stores no balance to read). The
balance check then sums the ledger inside the same transaction; the row lock
serializes concurrent writers on the same wallet, which is what keeps the
balance non-negative under Hard Case #4.

**Risk**: the per-operation ledger scan grows with wallet history (see
section 1 for the bounded-read and index mitigations).

**Mitigation**: wallet-level lock + ledger insert in one transaction. Balance
never stored, always computed from the append-only ledger.

---

## Summary of Design Strengths

1. **Append-only ledger** = Correct, auditable, idempotent
2. **Trigger-based mutation blocking** = Impossible to modify history
3. **UNIQUE constraints on payment_ref** = Idempotency enforced at DB level
4. **CHECK constraints for amounts** = Money correctness guaranteed
5. **WALLET as lock anchor** = Simple, effective concurrency control
6. **Configuration tables** = Admin-editable without code changes

## Areas for Improvement (Phase 2)

1. Add the covering index `ledger_entries (wallet_id, bucket, created_at DESC)` for the balance query
2. Consider partitioning ledger_entries by date
3. Consider materialized view for wallet balances — derived read model only, ledger stays the sole write model (measure at the 100 payments/s load test first)
