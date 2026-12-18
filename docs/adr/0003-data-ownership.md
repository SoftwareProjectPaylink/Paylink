# ADR 0003 — Data ownership

## Status

Accepted on 13 December 2026, revised on 15 December 2026.
Supersedes [the first version of this ADR](archive/0003-data-ownership-v1-superseded.md).

## Context

PayLink uses one PostgreSQL database. Its modules are
Accounts and Wallet, Biller Catalog, Payment Processing, Biller Integration,
Fees and Commissions, Notifications, Fraud and Reconciliation. Phase 2 introduces
event-driven behavior around Notifications, Fraud and Reconciliation, with
Notifications/Reconciliation extractable as services.

M1 wallet/fee tables exist. Other schemas are integration contracts in this
checkout. Ledger movements, fee allocation, commission and audit commit atomically.

## Decision drivers

Money correctness through transactions, locking and idempotency. Extractable
Notifications/Reconciliation services. Testability through ports and PostgreSQL.
Biller changes confined to Biller Integration and configuration.
Delivery within three weeks.

## Options considered

| Option | Benefits | Costs |
|---|---|---|
| A. Shared schema, unrestricted table access | Simple joins and transactions, low initial effort | Schema coupling complicates ownership, testing and extraction |
| B. One database, module-owned tables, ports, one integration migration for cross-module foreign keys | Local transactions, explicit boundaries, independent testing | Contract and migration coordination |
| C. Separate database/schema per module, no cross-module foreign keys | Stronger separation, extraction path | Separate databases require distributed consistency and operations. Separate schemas retain database coupling and need access controls |

## Decision

Choose B. Each table has one owner, and other modules access its data through
ports. Foreign keys enforce integrity. Transaction-aware owner ports share a
PostgreSQL client for atomic work. Network calls execute outside money transactions.

Owners read their tables. External access uses these ports. Proposed ports
require integration.

| Table or table group | Owning module | External readers and interface |
|---|---|---|
| accounts, account_blocks | Accounts and Wallet | Payment Processing/Fraud through AccountStatusPort |
| wallets, ledger_entries, holds, topups | Accounts and Wallet | Payment Processing through WalletOperationsPort. History through owner APIs |
| fee_rules, fee_promotions | Fees and Commissions | Payment Processing through FeeCalculatorPort |
| app_settings | Fees and Commissions | FeeCalculatorPort for commission, AccountStatusPort for daily limits, proposed SettingsPort for other consumers |
| commissions | Fees and Commissions | Admin/Reconciliation through proposed CommissionQueryPort |
| audit_log | M1 shared audit foundation | Support through proposed AuditQueryPort. Every module appends through AuditPort |
| billers, services | Biller Catalog | Payment Processing/Biller Integration through proposed BillerCatalogPort |
| bill_inquiries, payments, payment_transitions, idempotency_keys, refund_requests | Payment Processing | Support/Fraud/Reconciliation through proposed PaymentQueryPort |
| notifications | Notifications | Support through proposed NotificationQueryPort |
| settlement_files, reconciliation_records | Reconciliation | Support through proposed ReconciliationQueryPort |
| Fraud storage, schema pending | Fraud | Payment Processing through proposed FraudCheckPort |

Biller Integration exposes BillerGatewayPort. Notification and reconciliation
consumers build owned state from versioned payment events.

### Integration foreign keys

Add these contracts in one integration migration after agreeing parent keys and
types. Counterpart column names remain provisional.

| Source | Referenced key |
|---|---|
| payments.account_id, payments.wallet_id, optional payments.agent_wallet_id | accounts.id, wallets.id, wallets.id respectively |
| payments.service_id | services.id |
| holds.payment_ref, commissions.payment_ref | payments.reference, with a unique parent reference |
| fee_rules.biller_code, fee_promotions.biller_code | billers.code, with a unique parent code |
| notifications.payment_ref, optional reconciliation_records.payment_ref | payments.reference while sharing the database |

P3 already created commissions.agent_wallet_id → wallets.id. Validate that
existing constraint during integration. ledger_entries.payment_ref includes
top-ups and adjustments, so a payment foreign key requires a separate typed link.
Reconciliation retains unmatched external references with a nullable payment link.

Late dependencies permit independent development while schemas, UUID types and
references settle. Check existing references, fixtures and parent-row creation
order before validation. New constraints restrict deletion to preserve history.
During service extraction, replace consumer-to-payment constraints with event
identifiers and owned snapshots.

## Consequences

**Positive.** Atomic money/audit updates, replaceable port implementations,
isolated tests, adapter-based biller additions and extractable event consumers.

**Negative.** Shared database failure and deployment coupling, port/migration
coordination, constraint removal during extraction and hot-wallet lock queues.

## Risks and mitigations

- **Concurrent spending.** P6 funded 1, 7 and 37 holds of 10.01 EGP against
  2, 20 and 100 simultaneous connections. The naive baseline overspent.
  FOR UPDATE accepted exactly the funded counts, leaving zero available.
  Under READ COMMITTED, lock before a separate ledger read and retain the
  lock through commit. Retain concurrency tests and short transactions.
  Throughput requires the separate one-minute load test.
- **Boundary drift.** WalletWriter currently persists commission rows directly,
  and daily-limit access uses a concrete Fees service. Align these paths with
  transaction-aware commission and settings ports during integration.
- **Integration and extraction failures.** Validate references and test
  transactions/replay in PostgreSQL. Introduce durable event publication,
  deduplication and reconciliation before extracting consumers.

P6 evidence is in
[the concurrency suite](../../src/modules/accounts-wallet/infrastructure/wallet-concurrency.int-spec.ts)
and [the quality analysis](../m1_design_critique.md).
