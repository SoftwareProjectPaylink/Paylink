# ADR 0003 (v1, superseded): Data Ownership in the Modular Monolith

## Status

Superseded by [ADR 0003 — Data ownership](../0003-data-ownership.md) on 2026-12-15.
The original decision was accepted on 2026-12-13. This revision retains the
earlier discussion and P6 measurements.

## Context

PayLink is a modular monolith with the following modules:
- **Accounts and Wallet**: Customer accounts, wallets, ledger entries
- **Fees and Commissions**: Fee rules, promotions, commission records
- **Payments**: Payment processing, life cycle management
- **Biller Integration**: Adapters for ElectroCo, AquaCo, TopUpNet, NetCo
- **Notifications**: SMS, email, push notifications
- **Fraud Checks**: Velocity rules, limits, blocks

Each module must own its data with clear boundaries. Data crossing module boundaries must use defined ports (TypeScript interfaces).

## Decision

Each database table is owned by exactly one module:

| Table | Owning Module | Access Pattern |
|-------|--------------|----------------|
| `accounts` | Accounts and Wallet | Payment processing reads account status via `AccountStatusPort` |
| `wallets` | Accounts and Wallet | Payment processing reads balance via `WalletOperationsPort` |
| `ledger_entries` | Accounts and Wallet | Append-only; other modules write via `WalletOperationsPort` |
| `holds` | Accounts and Wallet | Payment processing updates status via `WalletOperationsPort` |
| `topups` | Accounts and Wallet | Agent/admin queries via repository |
| `account_blocks` | Accounts and Wallet | Fraud checks queries via `AccountStatusPort` |
| `fee_rules` | Fees and Commissions | Payment processing queries via `FeeCalculatorPort` |
| `fee_promotions` | Fees and Commissions | Payment processing queries via `FeeCalculatorPort` |
| `app_settings` | Fees and Commissions | All modules read via config service |
| `commissions` | Fees and Commissions | Payment processing writes via `WalletOperationsPort` |
| `payments` | Payments | Biller Integration writes via payment repository |
| `payment_transitions` | Payments | Internal tracking |
| `notifications` | Notifications | Payments writes via event, Notifications reads |
| `audit_log` | Accounts and Wallet (shared) | Every module writes via `AuditPort` |

## Consequences

### Hard case 4 evidence (P6, 2026-12-15)

The PostgreSQL integration suite
`src/modules/accounts-wallet/infrastructure/wallet-concurrency.int-spec.ts`
uses the production GuardedWallet, WalletWriter and transaction helper.
Each batch verifies N distinct PostgreSQL backend PIDs and READ COMMITTED.
All transactions meet a start barrier before acquiring the wallet lock.
The test-only naive baseline omits that lock and adds a second barrier after
all balance reads, forcing an unsafe interleaving without timing sleeps.
Each hold requests 10.01 EGP against funding of K times that amount.

| Implementation | N | K | Successful | InsufficientFundsError | Available EGP | Held EGP | Batch ms |
|---|---|---|---|---|---|---|---|
| Naive | 2 | 1 | 2 | 0 | -10.01 | 20.02 | 19 |
| Naive | 20 | 7 | 20 | 0 | -130.13 | 200.20 | 44 |
| Naive | 100 | 37 | 100 | 0 | -630.63 | 1001.00 | 169 |
| Wallet lock | 2 | 1 | 1 | 1 | 0.00 | 10.01 | 13 |
| Wallet lock | 20 | 7 | 7 | 13 | 0.00 | 70.07 | 80 |
| Wallet lock | 100 | 37 | 37 | 63 | 0.00 | 370.37 | 384 |

These are observed results from one local Docker PostgreSQL 16 run.
Batch time covers the start barrier and database work and excludes fixture
creation and post-run verification. The artificial baseline barrier and
different committed work make these timings unsuitable for ranking throughput.
The suite also checks every AVAILABLE ledger prefix, paired hold legs, raw
ledger sums, hold/audit counts, duplicate keys and simultaneous same-reference
replay. Two identical calls return equal results with one hold, two ledger legs
and one hold audit. The existing production lock passed without a code change.
M2 owns mapping InsufficientFundsError to the payment state Rejected.

The concurrency comparison in ten lines follows.

1. READ COMMITTED gives each statement a fresh snapshot of committed rows.
2. Every wallet debit must acquire its wallet anchor lock before reading funds.
3. FOR UPDATE makes competing holders of that wallet wait until transaction end.
4. A separate ledger query after lock acquisition sees the previous holder's commit.
5. The lock spans the funds check, paired ledger inserts and transactional audit.
6. After K committed holds, subsequent callers see insufficient available funds and roll back.
7. Without the lock, concurrent checks can approve the same money despite distinct unique references.
8. SERIALIZABLE detects unsafe dependencies, adding monitoring overhead and whole-transaction retries under contention.
9. Atomic conditional balance updates offer a shorter check but require a stored balance and ledger reconciliation.
10. Wallet locks preserve ledger-only balances, with hot-wallet queueing and ledger-scan cost as history grows.

The atomic-update alternative would require a design change because M1 stores
no balance column. Inserting ledger rows after a conditional SUM without
serialization retains the race. Wallet locking assumes every writer follows
the same protocol and the check uses a separate statement after acquiring
the lock. Biller network calls belong outside the wallet transaction.
The test container permits 150 connections for the 100-connection experiment.
Production pool configuration is independent of that test capacity.
PostgreSQL documents the relevant snapshot and locking behavior.
[Transaction isolation](https://www.postgresql.org/docs/16/transaction-iso.html)
and [explicit locking](https://www.postgresql.org/docs/16/explicit-locking.html).

### Positive
1. **Clear boundaries**: Adding a new biller (ElectroCo v2) only modifies Biller Integration
2. **Testability**: Other modules use in-memory fakes of ports
3. **Concurrency safety**: All money operations go through Accounts and Wallet
4. **Audit consistency**: Every money movement has an audit record in same transaction

### Negative
1. **More ports**: M2 (Payments) must depend on M1 public interfaces
2. **Potential performance**: Cross-module queries require port implementation
3. **Migration complexity**: Foreign keys across modules need careful ordering

### Neutral
1. **Database remains single**: No distributed transaction issues
2. **PostgreSQL handles**: Referential integrity at database level

## Alternatives Considered

### Option A: Shared Tables per Module
Allow Payments to store its own `payment_ref` column in `ledger_entries`.

**Rejected because**: Would duplicate payment reference logic, risk inconsistency between payment and ledger entries.

### Option B: Full Event-Driven Architecture
Payments publishes events, Wallets consumes, etc.

**Rejected because**: Phase 1 requires modular monolith; events can be added in Phase 2.

### Option C: Database Views for Cross-Module Queries
Create views like `wallet_with_balance` for Payments to read.

**Rejected because**: Complicates balance computation and may miss idempotency guarantees.

## Related

- [ADR 0001: Modular Monolith Architecture](./0001-modular-monolith.md)
- [ADR 0002: Hexagonal Ports and Adapters](./0002-hexagonal-ports-and-adapters.md)
- [Project Context: Module Ownership](./PROJECT_CONTEXT.md)
