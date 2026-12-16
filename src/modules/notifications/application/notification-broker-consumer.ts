import { Injectable, OnModuleInit } from '@nestjs/common';
import { BrokerPaymentEventConsumer } from './payment-event-broker-consumer';
import { NotificationObserver } from './notification-observer';
import { RabbitMqBrokerClient } from '../infrastructure/adapters/rabbitmq-broker-client';

export const PAYMENT_EVENT_ROUTING_KEYS = [
  'PaymentCompleted',
  'PaymentFailed',
  'PaymentRejected',
  'PaymentPending',
  'PaymentRefunded',
] as const;

@Injectable()
export class NotificationBrokerConsumer implements OnModuleInit {
  private readonly consumer: BrokerPaymentEventConsumer;

  constructor(
    private readonly broker: RabbitMqBrokerClient,
    observer: NotificationObserver,
  ) {
    this.consumer = new BrokerPaymentEventConsumer(broker, (event) => observer.handle(event));
  }

  async onModuleInit(): Promise<void> {
    if (process.env.PAYLINK_USE_BROKER !== 'true') return;
    for (const routingKey of PAYMENT_EVENT_ROUTING_KEYS) {
      await this.broker.subscribe(routingKey, (event) => this.consumer.consume(event));
    }
  }
}
