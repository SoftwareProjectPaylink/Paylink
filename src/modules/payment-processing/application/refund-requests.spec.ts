import Decimal from 'decimal.js';
import { WalletOperationsPort } from '../../accounts-wallet/domain/ports/wallet-operations.port';
import { DomainEventPublisher } from '../domain/ports/domain-event-publisher.port';
import { PaymentStorePort } from '../domain/ports/payment-store.port';
import { PaymentRecord } from '../domain/payment.types';
import { RefundRequestStorePort, RefundRequestRecord } from '../domain/ports/refund-request-store.port';
import { RefundRequests } from './refund-requests';
import { Queryable } from '../../../common/db/queryable';
import { TransactionService } from '../../../common/db/transaction.service';

describe('RefundRequests', () => {
  let payment: PaymentRecord;
  let payments: jest.Mocked<Omit<PaymentStorePort, 'withIdempotencyLock'>> &
    Pick<PaymentStorePort, 'withIdempotencyLock'>;
  let refunds: jest.Mocked<RefundRequestStorePort>;
  let wallets: jest.Mocked<WalletOperationsPort>;
  let events: jest.Mocked<DomainEventPublisher>;
  let transactions: Pick<TransactionService, 'withTransaction'>;
  let transactionContext: Queryable;
  let transactionDepth: number;
  let service: RefundRequests;
  let storedRequest: RefundRequestRecord | undefined;

  beforeEach(() => {
    storedRequest = undefined;
    transactionContext = { query: jest.fn().mockResolvedValue({ rows: [], rowCount: 0 }) };
    transactionDepth = 0;
    transactions = {
      withTransaction: async <T>(work: (client: Queryable) => Promise<T>) => {
        transactionDepth += 1;
        try {
          return await work(transactionContext);
        } finally {
          transactionDepth -= 1;
        }
      },
    };
    payment = {
      reference: 'payment-1',
      accountId: 'customer-1',
      walletId: 'wallet-1',
      idempotencyKey: 'key-1',
      billerCode: 'ELECTROCO',
      customerReference: 'meter-1',
      amount: new Decimal('100.00'),
      fee: new Decimal('2.50'),
      total: new Decimal('102.50'),
      state: 'Completed',
      createdAt: new Date(),
    };
    payments = {
      withIdempotencyLock: async <T>(
        accountId: string,
        key: string,
        operation: () => Promise<T>,
      ): Promise<T> => {
        void accountId;
        void key;
        return operation();
      },
      findByReference: jest.fn().mockResolvedValue(payment),
      listUnknownPayments: jest.fn().mockResolvedValue([]),
      findByIdempotencyKey: jest.fn(),
      createOrGet: jest.fn(),
      findTransitionsByReference: jest.fn(),
      findLedgerEntries: jest.fn().mockResolvedValue([]),
      transition: jest.fn(),
    };
    refunds = {
      find: jest.fn().mockImplementation(async () => storedRequest),
      create: jest.fn().mockImplementation(async (reference, requestedBy, reason) => {
        storedRequest = {
          paymentReference: reference,
          requestedBy,
          reason,
          status: 'PENDING',
          createdAt: new Date(),
        };
        return storedRequest;
      }),
      approve: jest.fn().mockImplementation(async (reference, approvedBy, reason) => {
        if (!storedRequest || storedRequest.paymentReference !== reference) throw new Error('Not found');
        storedRequest = { ...storedRequest, status: 'APPROVED', approvedBy, approvalReason: reason };
        return storedRequest;
      }),
    };
    wallets = {
      getBalance: jest.fn(),
      hold: jest.fn(),
      release: jest.fn(),
      capture: jest.fn(),
      credit: jest.fn(),
      refund: jest.fn().mockResolvedValue({
        success: true,
        paymentRef: payment.reference,
        refundedAmount: payment.total,
        refundedAt: new Date(),
      }),
    };
    events = {
      publish: jest.fn().mockImplementation(async () => {
        if (transactionDepth === 0) throw new Error('Outbox writes must share the payment transaction');
      }),
    };
    service = new RefundRequests(payments, refunds, wallets, events, transactions);
  });

  it('creates a refund request only for a completed payment', async () => {
    const request = await service.request(payment.reference, payment.accountId, 'Duplicate charge');
    expect(request.status).toBe('PENDING');

    payments.findByReference.mockResolvedValue({ ...payment, state: 'Unknown' });
    await expect(service.request(payment.reference, payment.accountId, 'Duplicate charge')).rejects.toThrow();
  });

  it('refunds a completed payment after support approval and makes approval idempotent', async () => {
    const request: RefundRequestRecord = await service.request(
      payment.reference,
      payment.accountId,
      'Incorrect bill payment',
    );
    await service.approve(payment.reference, 'support-1', 'Approved after review');
    await service.approve(payment.reference, 'support-1', 'Approved after review');

    expect(wallets.refund).toHaveBeenCalledTimes(1);
    expect(wallets.refund).toHaveBeenCalledWith(payment.reference, {
      paymentState: 'Completed',
      approvedBy: 'support-1',
      reason: 'Approved after review',
    }, transactionContext);
    expect(refunds.approve).toHaveBeenCalledWith(
      payment.reference,
      'support-1',
      'Approved after review',
      transactionContext,
    );
    expect(request.status).toBe('PENDING');
  });
});
