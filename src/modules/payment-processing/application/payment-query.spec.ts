import Decimal from 'decimal.js';
import { PaymentQuery } from './payment-query';
import { PaymentStorePort } from '../domain/ports/payment-store.port';
import { CreatePayment, PaymentRecord } from '../domain/payment.types';

describe('PaymentQuery listUnknownPayments', () => {
  it('returns only Unknown payment references and total amounts', async () => {
    const unknown = {
      reference: 'PAY-UNKNOWN',
      accountId: 'customer-1',
      walletId: 'wallet-1',
      idempotencyKey: 'idem-1',
      billerCode: 'ELECTROCO',
      customerReference: '12345678',
      amount: new Decimal('350.00'),
      fee: new Decimal('2.50'),
      total: new Decimal('352.50'),
      state: 'Unknown',
      createdAt: new Date(),
    } satisfies PaymentRecord;
    const store = {
      listUnknownPayments: async () => [
        { reference: unknown.reference, amount: unknown.total },
      ],
    } as Pick<PaymentStorePort, 'listUnknownPayments'>;
    const query = new PaymentQuery(store as PaymentStorePort);

    const result = await query.listUnknownPayments();

    expect(result).toEqual([
      { reference: 'PAY-UNKNOWN', amount: new Decimal('352.50') },
    ]);
  });
});
