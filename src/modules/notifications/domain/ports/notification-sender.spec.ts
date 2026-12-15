import Decimal from 'decimal.js';
import {
  AGENT_CONFIRMATION_NOTIFICATION_PORT,
  AgentConfirmationNotificationPort,
} from '../../../payment-processing/domain/ports/agent-payment-confirmation.port';
import { PaymentDomainEvent } from '../../../payment-processing/domain/payment.types';
import { NOTIFICATION_SENDER_PORT, NotificationSender } from './notification-sender.port';
import { FakeNotificationSenderAdapter } from '../../infrastructure/adapters/fake-notification-sender.adapter';

describe('NotificationSender & FakeNotificationSenderAdapter', () => {
  let adapter: FakeNotificationSenderAdapter;

  beforeEach(() => {
    adapter = new FakeNotificationSenderAdapter();
  });

  it('should export NOTIFICATION_SENDER_PORT matching M2 token', () => {
    expect(NOTIFICATION_SENDER_PORT).toBeDefined();
    expect(NOTIFICATION_SENDER_PORT).toBe(AGENT_CONFIRMATION_NOTIFICATION_PORT);
  });

  it('should conform to M2 AgentConfirmationNotificationPort at the type level', () => {
    const m2Port: AgentConfirmationNotificationPort = adapter;
    const m4Port: NotificationSender = adapter;
    expect(m2Port).toBe(adapter);
    expect(m4Port).toBe(adapter);
  });

  it('should record sent agent confirmation code messages', async () => {
    const expiresAt = new Date('2026-12-15T22:00:00.000Z');
    await adapter.sendAgentPaymentCode('cust-1', '482910', expiresAt);

    const messages = adapter.getSentMessages();
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      customerAccountId: 'cust-1',
      code: '482910',
      expiresAt,
    });
    expect(messages[0].sentAt).toBeInstanceOf(Date);
  });

  it('should clear recorded messages', async () => {
    await adapter.sendAgentPaymentCode('cust-1', '123456', new Date('2026-12-15T22:05:00.000Z'));
    adapter.clear();

    expect(adapter.getSentMessages()).toHaveLength(0);
  });

  it('should reuse M2 PaymentDomainEvent types directly', () => {
    const event: PaymentDomainEvent = {
      type: 'PaymentCompleted',
      payment: {
        reference: 'pay-1',
        accountId: 'cust-1',
        walletId: 'wal-1',
        idempotencyKey: 'idem-1',
        billerCode: 'ELECTROCO',
        customerReference: '12345',
        amount: new Decimal('100.00'),
        fee: new Decimal('2.50'),
        total: new Decimal('102.50'),
        state: 'Completed',
        createdAt: new Date('2026-12-15T21:00:00.000Z'),
      },
      occurredAt: new Date('2026-12-15T21:00:01.000Z'),
    };

    expect(event.type).toBe('PaymentCompleted');
  });
});
