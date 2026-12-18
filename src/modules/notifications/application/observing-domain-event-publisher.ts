import { Injectable } from '@nestjs/common';
import { DomainEventPublisher } from '../../payment-processing/domain/ports/domain-event-publisher.port';
import { PaymentDomainEvent } from '../../payment-processing/domain/payment.types';
import { NotificationDeliveryExhausted, NotificationObserver } from './notification-observer';

@Injectable()
export class ObservingDomainEventPublisher implements DomainEventPublisher {
  constructor(private readonly notifications: NotificationObserver) {}

  async publish(event: PaymentDomainEvent): Promise<void> {
    try {
      await this.notifications.handle(event);
    } catch (error) {
      // The terminal channel failure is already durable in notifications.
      if (!(error instanceof NotificationDeliveryExhausted)) throw error;
    }
  }
}
