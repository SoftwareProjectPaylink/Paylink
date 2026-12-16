# Observer Pattern - Notifications

## Problem

Payment outcome events must trigger SMS and push notifications without making
Payment Processing depend on notification providers or notification database
details. The same payment event should also be consumable in-process or through
RabbitMQ.

## Before

Before the Observer implementation, the notification module exposed only
`NotificationSender` for agent confirmation codes. The in-memory fake recorded
codes but did not observe payment lifecycle events:

```ts
export class FakeNotificationSenderAdapter implements NotificationSender {
  async sendAgentPaymentCode(
    customerAccountId: string,
    code: string,
    expiresAt: Date,
  ): Promise<void> {
    // Agent confirmation code only
  }
}
```

This is taken from commit `1eac035^`, before
`src/modules/notifications/application/notification-observer.ts` existed.

## Final Observer code

The observer subscribes to `PaymentDomainEvent` values and maps payment states
to channels:

- `PaymentCompleted` and `PaymentFailed`: SMS and push
- `PaymentRejected`, `PaymentPending`, and `PaymentRefunded`: push

```ts
@Injectable()
export class NotificationObserver implements AgentConfirmationNotificationPort {
  async handle(event: PaymentDomainEvent): Promise<void> {
    try {
      if (event.type === 'PaymentCompleted') {
        await this.notifyPair(event, 'Completed');
      } else if (event.type === 'PaymentFailed') {
        await this.notifyPair(event, 'Failed');
      } else if (event.type === 'PaymentRejected') {
        await this.notifyPush(event, 'Rejected');
      } else if (event.type === 'PaymentPending') {
        await this.notifyPush(event, 'Pending');
      } else if (event.type === 'PaymentRefunded') {
        await this.notifyPush(event, 'Refunded');
      }
    } catch {
      // Payment processing must continue if notification delivery fails.
    }
  }
}
```

The in-process adapter publishes directly to the observer:

```ts
export class ObservingDomainEventPublisher implements DomainEventPublisher {
  async publish(event: PaymentDomainEvent): Promise<void> {
    await this.notifications.handle(event);
  }
}
```

The broker adapter publishes the same event through RabbitMQ:

```ts
export class BrokerDomainEventPublisher implements DomainEventPublisher {
  async publish(event: PaymentDomainEvent): Promise<void> {
    await this.broker.publish(event.type, event);
  }
}
```

## Folder path mapping

| Pattern role | Folder/file |
|---|---|
| Subject contract | `src/modules/payment-processing/domain/ports/domain-event-publisher.port.ts` |
| Event type | `src/modules/payment-processing/domain/payment.types.ts` |
| Observer | `src/modules/notifications/application/notification-observer.ts` |
| In-process subject adapter | `src/modules/notifications/application/observing-domain-event-publisher.ts` |
| Broker subject adapter | `src/modules/notifications/application/broker-domain-event-publisher.ts` |
| Broker consumer | `src/modules/notifications/application/notification-broker-consumer.ts` |
| Broker transport | `src/modules/notifications/infrastructure/adapters/rabbitmq-broker-client.ts` |

## AI refactoring prompt

`[PLACEHOLDER - add your prompt]`

## AI answer

`[PLACEHOLDER - add the AI answer]`

## My critique

`[PLACEHOLDER - add your critique]`
