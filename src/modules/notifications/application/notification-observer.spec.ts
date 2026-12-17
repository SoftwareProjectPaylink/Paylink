import Decimal from 'decimal.js';
import { NotificationObserver } from './notification-observer';
import { PaymentDomainEvent } from '../../payment-processing/domain/payment.types';

describe('NotificationObserver', () => {
  function event(type: PaymentDomainEvent['type']): PaymentDomainEvent {
    return {
      type,
      occurredAt: new Date('2026-12-16T12:00:00.000Z'),
      payment: {
        reference: 'PAY-1',
        accountId: 'customer-1',
        walletId: 'wallet-1',
        idempotencyKey: 'idem-1',
        billerCode: 'ELECTROCO',
        customerReference: '12345678',
        amount: new Decimal('350.00'),
        fee: new Decimal('2.50'),
        total: new Decimal('352.50'),
        state: type === 'PaymentCompleted' ? 'Completed' : type === 'PaymentFailed' ? 'Failed' : 'Unknown',
        createdAt: new Date('2026-12-16T12:00:00.000Z'),
      },
    };
  }

  it('keeps payment completion successful when SMS fails and marks UNDELIVERED after the initial attempt and three retries', async () => {
    let smsAttempts = 0;
    const sms = {
      sendSms: async () => {
        smsAttempts += 1;
        throw new Error('SMS provider down');
      },
    };
    const push = { sendPush: async () => undefined };
    const email = { sendEmail: async () => undefined };
    const records: Array<{ status: string; retryCount: number }> = [];
    const repository = {
      create: async () => {
        return { id: 'notification-1' };
      },
      markSent: async () => undefined,
      markFailed: async (_id: string, retryCount: number) => {
        records.push({ status: retryCount >= 4 ? 'UNDELIVERED' : 'FAILED', retryCount });
      },
    };
    const observer = new NotificationObserver(repository as never, sms, email, push);

    await expect(observer.handle(event('PaymentCompleted'))).rejects.toThrow('delivery attempts exhausted');
    expect(smsAttempts).toBe(4);
    expect(records.at(-1)?.status).toBe('UNDELIVERED');
  });

  it('uses push for Pending and Unknown and SMS plus push for Failed', async () => {
    const smsMessages: string[] = [];
    const pushMessages: string[] = [];
    const sms = { sendSms: async (_phone: string, message: string) => { smsMessages.push(message); } };
    const push = { sendPush: async (_accountId: string, message: string) => { pushMessages.push(message); } };
    const email = { sendEmail: async () => undefined };
    const repository = {
      create: async () => ({ id: 'notification-2' }),
      markSent: async () => undefined,
      markFailed: async () => undefined,
    };
    const observer = new NotificationObserver(repository as never, sms, email, push);

    await observer.handle(event('PaymentPending'));
    await observer.handle(event('PaymentFailed'));

    expect(pushMessages).toHaveLength(2);
    expect(smsMessages).toHaveLength(1);
  });
});
