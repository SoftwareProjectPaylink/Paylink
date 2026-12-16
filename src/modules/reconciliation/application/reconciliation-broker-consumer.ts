import { Injectable, OnModuleInit } from '@nestjs/common';
import { PaymentDomainEvent } from '../../payment-processing/domain/payment.types';
import { BrokerPaymentEventConsumer } from '../../notifications/application/payment-event-broker-consumer';
import { PAYMENT_EVENT_ROUTING_KEYS } from '../../notifications/application/notification-broker-consumer';
import { RabbitMqReconciliationClient } from '../infrastructure/adapters/rabbitmq-reconciliation-client';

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
    for (const routingKey of PAYMENT_EVENT_ROUTING_KEYS) {
      await this.broker.subscribe(routingKey, (event) => this.consumer.consume(event));
    }
  }
}
