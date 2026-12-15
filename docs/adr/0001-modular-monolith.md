# ADR 0001 — Modular Monolith Architecture

## Status

Proposed; requires team review.

## Context

PayLink is a money-handling backend with a fixed deadline and a small team.
Wallet and payment changes need reliable local database transactions, while
biller protocols and operational concerns differ by module. The system must
remain testable and allow a biller adapter to change without rewriting payment
or wallet logic.

## Options considered

| Option | Benefits | Costs |
|---|---|---|
| Layered monolith without module boundaries | Simple deployment and fewer interfaces | Business modules can depend on one another's tables and implementation details |
| Hexagonal modular monolith | One deployable application with explicit module ownership and replaceable adapters | Requires agreed ports and coordination across module boundaries |
| Microservices from Phase 1 | Independent deployment and scaling | Adds network failure modes, distributed consistency and operations before boundaries are proven |

## Decision

Use a **hexagonal modular monolith** for Phase 1. Each module owns its domain
logic and data. Cross-module requests use public interfaces; database and
external-service details stay behind adapters. Keep money movements and their
payment-state changes in one local database transaction, and keep biller network
calls outside that transaction.

Evolve Notifications and Reconciliation toward event-driven consumers in Phase
2 without splitting every module into a service.

## Consequences

**Positive:** The team can run one local stack, test modules independently,
protect payment and wallet boundaries, and replace a biller adapter without
changing payment orchestration.

**Trade-offs:** Shared deployment and database failures affect the application
as a whole. Ports, migrations, and transaction ownership require team agreement.
The architecture does not provide independent service scaling in Phase 1.

## Validation

- Enforce module ownership through ports and code review.
- Run unit and PostgreSQL integration tests for payment, wallet, and audit
  transaction boundaries.
- Measure the 100-payments-per-second target and healthy-biller behavior during
  an outage before claiming those quality targets are met.

## Related decisions

- [ADR 0002 — Hexagonal ports and adapters](0002-hexagonal-ports-and-adapters.md)
- [ADR 0003 — Data ownership](003-data-ownership.md)
- [Architecture declaration](../design/architecture_declaration.md)
