# ADR 0002 — Hexagonal Ports and Adapters

## Status

Proposed; requires team review.

## Context

Payment Processing coordinates Accounts and Wallet, Biller Catalog, Fees and
Commissions, Fraud Checks, Biller Integration, Notifications, and Reconciliation.
The modules need to exchange requests and payment outcomes without reading one
another's tables. Payment outcomes must remain processable after callbacks,
re-queries, or reconciliation resolve an `Unknown` payment.

## Options considered

| Option | Benefits | Costs |
|---|---|---|
| Direct module and table access | Few interfaces and convenient queries | Couples modules to schemas and makes ownership and future extraction harder |
| Synchronous public ports plus in-process domain events | Clear contracts, simple Phase 1 deployment, and suitable for immediate queries and commands | Consumers share the application's availability; event delivery is not durable by itself |
| RabbitMQ message broker for payment lifecycle events | Durable queues, consumer isolation, retries and dead-letter handling | Adds broker operations, eventual consistency and delivery/ordering complexity |

## Decision

Use public TypeScript ports for synchronous cross-module requests. Payment
Processing exposes `PaymentCommands` for late biller outcomes and
`PaymentQuery` for payment lookup/history. Biller Integration and Reconciliation
must resolve payments through these contracts, not update payment tables
directly.

Publish payment lifecycle events through `DomainEventPublisher`. Use an
in-process adapter in Phase 1; evolve Notifications and Reconciliation to
broker-backed consumers in Phase 2. A database transaction commits payment and
wallet state before the corresponding event is published. If durable delivery
is required, add and review an outbox before claiming delivery is guaranteed.

### Module communication comparison

| Option | Performance | Reliability | Modifiability |
|---|---|---|---|
| Direct calls | Lowest latency and simplest tracing | A dependency failure is returned to the caller | Strongest schema/code coupling |
| In-process events | Low latency and no broker hop | No cross-process durability; process failure can lose an event | Loose consumer coupling, but consumers share process lifetime |
| RabbitMQ | Small publish/network overhead; decouples work from payment latency | Broker buffering, acknowledgements, retries and dead-letter queues improve consumer resilience | New consumers can subscribe without changing the publisher |

RabbitMQ is used only for the event-driven evolution of Notifications and
Reconciliation. The existing synchronous ports remain authoritative for payment
commands and queries. The broker path is optional and disabled by default,
because money-state transitions must not depend on broker availability.

## Consequences

**Positive:** Module ownership is explicit, unit tests can substitute ports, and
late callbacks share the same transition checks as synchronous biller results.

**Trade-offs:** Ports need coordinated versioning. The Phase 1 in-process event
publisher is not a durable queue and may lose an event if the process fails
after a database commit. A broker or transactional outbox is a future decision,
not an implied guarantee of the current publisher.

## Related decisions

- [ADR 0001 — Modular monolith architecture](0001-modular-monolith.md)
- [ADR 0003 — Data ownership](003-data-ownership.md)
- [Architecture declaration](../design/architecture_declaration.md)
