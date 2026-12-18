# Architecture Declaration: Hexagonal Modular Monolith

## 1. Architecture Decision
PayLink Phase 1 is built as a **hexagonal (ports and adapters) modular monolith**: eight modules deployed as one application. Business logic sits in the center and talks to the outside world only through ports. Ports and adapters are applied fully **only where an external system is involved** (billers, notification providers, database). Modules with pure business rules stay simple inside, to avoid empty interfaces. The framework and database will be declared by the DevOps member.

## 2. Why This Fits PayLink
* **Modifiability:** Each biller's protocol, signing and unit conversion live in one adapter. Adding a biller or absorbing ElectroCo v2 (new fields, piasters, signed requests) changes only that adapter and configuration.
* **Resilience:** Each adapter owns its timeout and error handling, so one failing biller does not block the others.
* **Correctness:** Ledger rules, idempotency and the payment state machine are in a framework-free domain core. Every state change and its ledger entries are written in the same database transaction (NFR-10). Every money movement goes through `AuditPort` (NFR-6).
* **Testability:** The domain can be unit tested with fake billers (slow, refusing, duplicate callback), without Docker. This supports the 70% coverage goal.

## 3. Rejected Alternatives
* **Plain layered architecture:** Less boilerplate, but biller formats and database details tend to leak into business code, so ElectroCo v2 would touch many files. PayLink's protocol diversity outweighs the saved effort.
* **Microservices (Phase 1):** They add distributed transactions, network failures and DevOps overhead before module boundaries are stable. This is too risky for a small team with a fixed deadline.

## 4. Module Mapping

| Module | Domain core | Ports (interfaces) | Adapters |
|---|---|---|---|
| **Accounts and Wallet** | Balances computed from ledger entries, holds, verification limits, block status, house wallet | **Defines** `AuditPort` (shared, used by every module); `WalletRepository`. **Offers** `WalletOperations` and `AccountStatusPort` (section 4.1) | Database adapter, REST controller |
| **Biller Catalog** | Biller and service rules, input fields, amount bounds | Simple layering, `CatalogRepository` | Database adapter, admin REST controller |
| **Payment Processing** | Payment state machine, idempotency, orchestration, agent confirmation codes | **Defines** `BillerGatewayPort`; `PaymentRepository`, `DomainEventPublisher`. **Offers** `PaymentCommands`, `PaymentQuery`, `PaymentHistoryQuery` (section 4.1) | REST controller, database adapter, in-process event publisher |
| **Biller Integration** | Normalized inquiry and payment result models, 10-second timeout handling, the status-check call and the re-query schedule for Unknown payments (1, 5 and 15 minutes), callback handling (small core) | **Implements** `BillerGatewayPort` (including `checkStatus`) | One adapter per biller (ElectroCo, AquaCo, TopUpNet; NetCo is optional in the brief and not built) plus a factory that selects the adapter; TopUpNet callback endpoint; scheduler trigger for re-queries |
| **Fees and Commissions** | Fixed, percentage, tiered and promotion fees; 40% agent commission | Simple layering, `FeeConfigRepository`. **Offers** `FeeCalculator` (section 4.1) | Database config adapter |
| **Notifications** | Templates, retry rule (3 attempts), undelivered state | `SmsProviderPort`, `EmailPort`, `PushPort`. **Offers** `NotificationSender` (section 4.1) | Mock SMS, email and push adapters; in-process event handler |
| **Fraud Checks** | Rule chain: daily limit, velocity, blocked account | `PaymentHistoryPort`, `AccountStatusPort` (both implemented through other modules' public interfaces, section 4.1). **Offers** `FraudCheckPort` | In-process adapters that call `PaymentHistoryQuery` and `AccountStatusPort` |
| **Reconciliation** | Settlement matching, mismatch detection, Unknown resolution | `SettlementFilePort`, `ReconciliationRepository`. **Uses** `PaymentQuery` and `PaymentCommands` | CSV file adapter, database adapter, scheduler trigger |

### 4.1 Module-to-module interfaces

These are the public interfaces one module offers to another. They are plain in-process calls, not external ports. `AuditPort` is shared: every module that moves money or performs an admin action writes to it.

| Interface | Owned by | Used by | Purpose |
|---|---|---|---|
| `AuditPort` | Accounts and Wallet | All modules | Record who did what, when and why for every money movement and admin action (NFR-6) |
| `WalletOperations` | Accounts and Wallet | Payment Processing, Fees and Commissions | Balances, top-up, hold, release, capture, fee credit to the house wallet, commission credit, refund of a Failed payment. Each call writes its ledger entries in the caller's transaction |
| `AccountStatusPort` | Accounts and Wallet | Fraud Checks, Payment Processing | Read verification level and block status; write a block (velocity rule) with its reason and optional end time |
| `CatalogQuery` | Biller Catalog | Payment Processing | Service rules: active flag, input rules, minimum and maximum amounts, integration style |
| `FeeCalculator` | Fees and Commissions | Payment Processing | Fee for a service and amount (including promotions), and the agent commission |
| `FraudCheckPort` | Fraud Checks | Payment Processing | Run the rule chain before funds are held and return pass or block with a reason |
| `PaymentHistoryQuery` | Payment Processing | Fraud Checks (through `PaymentHistoryPort`) | Daily total and recent attempt counts for an account |
| `PaymentQuery` | Payment Processing | Reconciliation, support search | Find payments by reference, amount and state |
| `PaymentCommands` | Payment Processing | Biller Integration, Reconciliation | Apply a late outcome to a payment: a TopUpNet callback, a re-query result, or a reconciliation result for an Unknown payment. Payment Processing checks the transition, so duplicates are ignored |
| `NotificationSender` | Notifications | Payment Processing | Send a message that has no payment yet (the agent confirmation code). Payment outcomes use events instead |

Reconciliation, the TopUpNet callback endpoint and the re-query scheduler all enter Payment Processing only through `PaymentCommands`.

## 5. Dependency Rules
1. **Inward only:** The domain core depends on no framework, database or SDK. Adapters depend on ports, never the reverse.
2. **Module encapsulation:** Modules communicate only through the public interfaces in section 4.1 or domain events, never by reading another module's tables. For example, Fraud Checks reads payment history through `PaymentHistoryQuery` and the block status through `AccountStatusPort`, not from the `payments` or `users` tables.
3. **One adapter per biller:** All biller-specific serialization, signing and conversion stays inside Biller Integration.

## 6. Path to Phase 2
Payment Processing publishes five events: `PaymentCompleted`, `PaymentFailed`, `PaymentRejected`, `PaymentPending` (the payment became Unknown) and `PaymentRefunded`. They go through `DomainEventPublisher`, backed by an in-process adapter in Phase 1. In Phase 2, replacing that adapter with a message broker lets Notifications and Reconciliation consume events asynchronously without changing domain logic.

