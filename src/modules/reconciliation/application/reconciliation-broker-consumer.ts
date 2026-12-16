import { Injectable, OnModuleInit } from '@nestjs/common';
import { PaymentDomainEvent } from '../../payment-processing/domain/payment.types';
import { BrokerPaymentEventConsumer } from '../../notifications/application/payment-event-broker-consumer';
import { RabbitMqReconciliationClient } from '../infrastructure/adapters/rabbitmq-reconciliation-client';

const PAYMENT_EVENT_TYPES = [
  'PaymentCompleted',
  'PaymentFailed',
  'PaymentRejected',
  'PaymentPending',
  'PaymentRefunded',
] as const;

@Injectable()
export class ReconciliationBrokerConsumer implements OnModuleInit {
  private readonly consumer: BrokerPaymentEventConsumer;

  constructor(private readonly broker: RabbitMqReconciliationClient) {
    this.consumer = new BrokerPaymentEventConsumer(
      broker,
      async (event: PaymentDomainEvent) => {
        void event;
      },
    );
  }

  async onModuleInit(): Promise<void> {
    if (process.env.PAYLINK_USE_BROKER !== 'true') return;
    for (const routingKey of PAYMENT_EVENT_TYPES) {
      await this.broker.subscribe(routingKey, (event) => this.consumer.consume(event));
    }
  }
}
