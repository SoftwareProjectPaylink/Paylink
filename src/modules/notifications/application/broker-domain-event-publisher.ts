import { Injectable } from '@nestjs/common';
import { DomainEventPublisher } from '../../payment-processing/domain/ports/domain-event-publisher.port';
import { PaymentDomainEvent } from '../../payment-processing/domain/payment.types';
import { RabbitMqBrokerClient } from '../infrastructure/adapters/rabbitmq-broker-client';

@Injectable()
export class BrokerDomainEventPublisher implements DomainEventPublisher {
  constructor(private readonly broker: RabbitMqBrokerClient) {}

  async publish(event: PaymentDomainEvent): Promise<void> {
    await this.broker.publish(event.type, event);
  }
}
