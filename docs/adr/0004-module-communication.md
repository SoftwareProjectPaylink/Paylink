# ADR 0004 — How modules communicate

## Status

Accepted on 18 December 2026.

## Context

PayLink modules must coordinate payment work without reading another module's
tables. Some operations need an immediate response, while notifications and
reconciliation can process payment outcomes asynchronously. The design must
balance request latency, delivery reliability, and the ability to add or change
consumers without coupling them to payment processing.

## Options considered

| Option | Performance | Reliability | Modifiability |
|---|---|---|---|
| Direct calls through public ports | Lowest latency and straightforward request/response behavior | A dependency failure is returned to the caller; the caller and callee must both be available | Interfaces keep table ownership separate, but the caller depends on the callee's contract |
| In-process domain events | Low overhead with no network hop; suitable for local event consumers | Consumers share the application's process lifetime; events are not durable and can be lost if the process fails | Publishers do not call each consumer directly, but all consumers still deploy in the same process |
| RabbitMQ message broker | Adds publish and network overhead; consumers process work asynchronously | Acknowledgements, retries, and dead-letter queues improve resilience, but consumers must handle redelivery | New consumers can subscribe without adding publisher-to-consumer calls; broker schemas and operations add coordination |

## Decision

Use public TypeScript ports for synchronous cross-module queries and commands.
Payment Processing owns its data; other modules must not read or update its
tables directly.

Publish payment lifecycle events through the existing domain-event publisher.
Use in-process delivery when broker mode is disabled. Use RabbitMQ consumers
for Notifications and Reconciliation when `PAYLINK_USE_BROKER=true`; the
Compose stack enables this mode, while `.env.example` keeps it disabled for
local runs. Consumers must tolerate duplicate delivery.

Payment and wallet state transitions remain authoritative in Payment
Processing and do not depend on a notification or reconciliation consumer
being available. Broker-backed event delivery is asynchronous and does not
replace the synchronous ports.

## Consequences

**Positive:** Synchronous operations have a clear request/response contract,
and event consumers can evolve separately from the payment publisher.

**Trade-offs:** In-process events are not durable. RabbitMQ adds operations and
eventual consistency, and at-least-once delivery requires idempotent consumers.
The broker does not make payment and wallet state transitions atomic with
consumer processing.
