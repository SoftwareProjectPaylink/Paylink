import Decimal from 'decimal.js';
import { agentConfirmationTemplate, paymentTemplate } from './notification-templates';
import { ObservingDomainEventPublisher } from './observing-domain-event-publisher';
import { BrokerDomainEventPublisher } from './broker-domain-event-publisher';
import { NotificationBrokerConsumer } from './notification-broker-consumer';
import { PaymentDomainEvent } from '../../payment-processing/domain/payment.types';

describe('Notification event and template coverage', () => {
  const event: PaymentDomainEvent = {
    type: 'PaymentCompleted',
    occurredAt: new Date('2026-12-16T12:00:00.000Z'),
    payment: {
      reference: 'PAY-COV-1',
      accountId: 'customer-1',
      walletId: 'wallet-1',
      idempotencyKey: 'idem-cov-1',
      billerCode: 'ELECTROCO',
      customerReference: '12345678',
      amount: new Decimal('350.00'),
      fee: new Decimal('2.50'),
      total: new Decimal('352.50'),
      state: 'Completed',
      createdAt: new Date('2026-12-16T12:00:00.000Z'),
    },
  };

  it('renders Arabic and English payment and agent confirmation templates', () => {
    expect(paymentTemplate('Completed', 'P-1')).toContain('P-1');
    expect(paymentTemplate('Failed', 'P-2', 'en')).toContain('failed');
    expect(paymentTemplate('Rejected', 'P-3', 'en')).toContain('rejected');
    expect(paymentTemplate('Pending', 'P-4', 'en')).toContain('processed');
    expect(paymentTemplate('Unknown', 'P-5', 'en')).toContain('confirmation');
    expect(paymentTemplate('Refunded', 'P-6', 'en')).toContain('refunded');
    expect(paymentTemplate('Refunded', 'P-7')).toContain('P-7');
    expect(agentConfirmationTemplate('123456', new Date('2026-12-16T12:00:00Z'), 'en'))
      .toContain('123456');
    expect(agentConfirmationTemplate('654321', new Date('2026-12-16T12:00:00Z')))
      .toContain('654321');
  });

  it('publishes in-process and broker events', async () => {
    const handled: PaymentDomainEvent[] = [];
    const observer = { handle: async (value: PaymentDomainEvent) => { handled.push(value); } } as never;
    const inProcess = new ObservingDomainEventPublisher(observer);
    await inProcess.publish(event);
    expect(handled).toEqual([event]);

    const published: Array<{ routingKey: string; event: PaymentDomainEvent }> = [];
    const broker = {
      publish: async (routingKey: string, value: PaymentDomainEvent) => {
        published.push({ routingKey, event: value });
      },
    } as never;
    await new BrokerDomainEventPublisher(broker).publish(event);
    expect(published).toEqual([{ routingKey: 'PaymentCompleted', event }]);
  });

  it('does not subscribe when broker mode is disabled', async () => {
    delete process.env.PAYLINK_USE_BROKER;
    const subscribe = jest.fn();
    const broker = { subscribe } as never;
    const observer = { handle: jest.fn() } as never;
    await new NotificationBrokerConsumer(broker, observer).onModuleInit();
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('subscribes to all five event types when broker mode is enabled', async () => {
    process.env.PAYLINK_USE_BROKER = 'true';
    const subscribe = jest.fn().mockResolvedValue(undefined);
    const broker = { subscribe } as never;
    const observer = { handle: jest.fn().mockResolvedValue(undefined) } as never;
    await new NotificationBrokerConsumer(broker, observer).onModuleInit();
    expect(subscribe).toHaveBeenCalledTimes(5);
    delete process.env.PAYLINK_USE_BROKER;
  });
});
