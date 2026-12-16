import { Injectable } from '@nestjs/common';
import { DomainEventPublisher } from '../../payment-processing/domain/ports/domain-event-publisher.port';
import { PaymentDomainEvent } from '../../payment-processing/domain/payment.types';
import { NotificationObserver } from './notification-observer';

@Injectable()
export class ObservingDomainEventPublisher implements DomainEventPublisher {
  constructor(private readonly notifications: NotificationObserver) {}

  async publish(event: PaymentDomainEvent): Promise<void> {
    await this.notifications.handle(event);
  }
}
