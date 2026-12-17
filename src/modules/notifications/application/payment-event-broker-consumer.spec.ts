import { PaymentDomainEvent } from '../../payment-processing/domain/payment.types';
import Decimal from 'decimal.js';
import { BrokerPaymentEventConsumer } from './payment-event-broker-consumer';

class FakeBrokerClient {
  deadLetters: Array<{ routingKey: string; event: PaymentDomainEvent }> = [];
  subscriptions: Array<{ routingKey: string; handler: (event: PaymentDomainEvent) => Promise<void> }> = [];

  async subscribe(routingKey: string, handler: (event: PaymentDomainEvent) => Promise<void>) {
    this.subscriptions.push({ routingKey, handler });
  }

  async deadLetter(routingKey: string, event: PaymentDomainEvent) {
    this.deadLetters.push({ routingKey, event });
  }
}

describe('BrokerPaymentEventConsumer', () => {
  const event: PaymentDomainEvent = {
    type: 'PaymentCompleted',
    occurredAt: new Date('2026-12-16T12:00:00.000Z'),
    payment: {
      reference: 'PAY-BROKER-1',
      accountId: 'customer-1',
      walletId: 'wallet-1',
      idempotencyKey: 'idem-broker-1',
      billerCode: 'ELECTROCO',
      customerReference: '12345678',
      amount: new Decimal('350.00'),
      fee: new Decimal('2.50'),
      total: new Decimal('352.50'),
      state: 'Completed',
      createdAt: new Date('2026-12-16T12:00:00.000Z'),
    },
  };

  it('processes the same event twice only once', async () => {
    const broker = new FakeBrokerClient();
    let handled = 0;
    const consumer = new BrokerPaymentEventConsumer(
      broker as never,
      async () => { handled += 1; },
    );

    await consumer.consume(event);
    await consumer.consume(event);

    expect(handled).toBe(1);
  });

  it('retries three times and sends exhausted events to the dead-letter queue', async () => {
    const broker = new FakeBrokerClient();
    let attempts = 0;
    const consumer = new BrokerPaymentEventConsumer(
      broker as never,
      async () => {
        attempts += 1;
        throw new Error('consumer unavailable');
      },
    );

    await consumer.consume(event);

    expect(attempts).toBe(3);
    expect(broker.deadLetters).toEqual([
      { routingKey: 'PaymentCompleted', event },
    ]);
  });
});
