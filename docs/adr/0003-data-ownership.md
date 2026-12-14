# ADR-3: Data Ownership in the Modular Monolith

## Status

Accepted (2026-12-13)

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

- [ADR-1: Modular Monolith Architecture](./0001-modular-monolith.md)
- [ADR-2: Hexagonal Ports and Adapters](./0002-hexagonal-architecture.md)
- [Project Context: Module Ownership](./PROJECT_CONTEXT.md)