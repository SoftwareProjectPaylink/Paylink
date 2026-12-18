import Decimal from 'decimal.js';
import {
  BillerPaymentOutcome,
} from '../../../biller-integration/models/biller.models';
import { BillerGatewayPort } from '../../../biller-integration/ports/biller-gateway.port';
import {
  AccountStatusPort,
  AccountStatus,
} from '../../accounts-wallet/domain/ports/account-status.port';
import { WalletOperationsPort } from '../../accounts-wallet/domain/ports/wallet-operations.port';
import { FeeCalculatorPort } from '../../fees-commissions/domain/ports/fee-calculator.port';
import { FraudCheckPort } from '../../fraud-checks/domain/ports/fraud-check.port';
import { DomainEventPublisher } from '../domain/ports/domain-event-publisher.port';
import { PaymentStorePort } from '../domain/ports/payment-store.port';
import { CreatePayment, PaymentRecord } from '../domain/payment.types';
import { PaymentEvent, transitionPayment } from '../domain/payment-state';
import { UnknownPaymentRetryPolicy } from '../domain/ports/unknown-payment-retry.port';
import { PayBillCommand, PaymentProcessing } from './payment-processing';
import { Queryable } from '../../../common/db/queryable';
import { TransactionService } from '../../../common/db/transaction.service';

class PaymentStoreFake implements PaymentStorePort {
  readonly records = new Map<string, PaymentRecord>();
  readonly transactionContexts: Array<{
    event: PaymentEvent;
    transaction?: Queryable;
    retrySchedule?: { unknownSince: Date; nextRetryAt: Date };
  }> = [];
  readonly history = new Map<string, Array<{
    fromState?: PaymentRecord['state'];
    toState: PaymentRecord['state'];
    event: string;
    reason?: string;
    occurredAt: Date;
  }>>();

  async withIdempotencyLock<T>(accountId: string, key: string, operation: () => Promise<T>) {
    void accountId;
    void key;
    return operation();
  }

  async findByIdempotencyKey(accountId: string, key: string) {
    return [...this.records.values()].find(p => p.accountId === accountId && p.idempotencyKey === key);
  }

  async createOrGet(input: CreatePayment) {
    const previous = await this.findByIdempotencyKey(input.accountId, input.idempotencyKey);
    if (previous) return { payment: previous, created: false };
    const payment: PaymentRecord = { ...input, state: 'Initiated', createdAt: new Date() };
    this.records.set(payment.reference, payment);
    return { payment, created: true };
  }

  async findByReference(reference: string) {
    return this.records.get(reference);
  }

  async listUnknownPayments() {
    return [...this.records.values()]
      .filter(payment => payment.state === 'Unknown')
      .map(payment => ({ reference: payment.reference, amount: payment.total }));
  }

  async findTransitionsByReference(reference: string) {
    return this.history.get(reference) ?? [];
  }

  async findLedgerEntries() {
    return [];
  }

  async transition(
    reference: string,
    expectedState: PaymentRecord['state'],
    event: PaymentEvent,
    reason?: string,
    transaction?: Queryable,
    retrySchedule?: { unknownSince: Date; nextRetryAt: Date },
  ) {
    this.transactionContexts.push({ event, transaction, retrySchedule });
    const payment = this.records.get(reference);
    if (!payment || payment.state !== expectedState) throw new Error('Concurrent payment update');
    const updated = { ...payment, state: transitionPayment(payment.state, event), reason };
    this.records.set(reference, updated);
    this.history.set(reference, [
      ...(this.history.get(reference) ?? []),
      { fromState: payment.state, toState: updated.state, event, reason, occurredAt: new Date() },
    ]);
    return updated;
  }
}

describe('PaymentProcessing', () => {
  let store: PaymentStoreFake;
  let status: jest.Mocked<AccountStatusPort>;
  let wallets: jest.Mocked<WalletOperationsPort>;
  let fees: jest.Mocked<FeeCalculatorPort>;
  let fraud: jest.Mocked<FraudCheckPort>;
  let billers: jest.Mocked<BillerGatewayPort>;
  let events: jest.Mocked<DomainEventPublisher>;
  let transactions: Pick<TransactionService, 'withTransaction'>;
  let transactionContext: Queryable;
  let transactionDepth: number;
  let service: PaymentProcessing;
  const command: PayBillCommand = {
    accountId: 'account-1',
    walletId: 'wallet-1',
    idempotencyKey: 'key-1',
    billerCode: 'ELECTROCO',
    customerReference: 'meter-1',
    amount: new Decimal('350.00'),
  };
  const accountStatus: AccountStatus = {
    exists: true,
    blocked: false,
    verificationLevel: 'basic',
    dailyLimit: new Decimal('5000.00'),
  };
  const retryPolicy: UnknownPaymentRetryPolicy = {
    retryAfterMinutes: [1, 5, 15],
    pollIntervalMs: 5_000,
    leaseSeconds: 30,
    batchSize: 10,
  };

  beforeEach(() => {
    store = new PaymentStoreFake();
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
    status = { getStatus: jest.fn().mockResolvedValue(accountStatus) };
    wallets = {
      getBalance: jest.fn(),
      hold: jest.fn().mockResolvedValue({ success: true, paymentRef: 'ref', walletId: 'wallet-1',
        amount: new Decimal('352.50'), heldAt: new Date() }),
      release: jest.fn().mockResolvedValue({ success: true, paymentRef: 'ref', walletId: 'wallet-1',
        releasedAt: new Date() }),
      capture: jest.fn().mockResolvedValue({ success: true, paymentRef: 'ref', walletId: 'wallet-1',
        capturedAmount: new Decimal('352.50'), feeAmount: new Decimal('2.50'), capturedAt: new Date() }),
      credit: jest.fn(),
      refund: jest.fn(),
    };
    fees = {
      calculate: jest.fn().mockResolvedValue({ fee: new Decimal('2.50'), ruleApplied: 'FIXED' }),
      commissionFor: jest.fn().mockResolvedValue(new Decimal('0')),
    };
    fraud = { check: jest.fn().mockResolvedValue({ passed: true }) };
    billers = {
      inquire: jest.fn(),
      submitPayment: jest.fn().mockImplementation(async () => {
        if (transactionDepth !== 0) throw new Error('Biller calls must be outside database transactions');
        return { outcome: BillerPaymentOutcome.COMPLETED };
      }),
      checkStatus: jest.fn(),
    };
    events = {
      publish: jest.fn().mockImplementation(async () => {
        if (transactionDepth === 0) throw new Error('Outbox writes must share the payment transaction');
      }),
    };
    service = new PaymentProcessing(
      store, status, wallets, fees, fraud, billers, events, transactions, retryPolicy,
    );
  });

  it('uses the same transaction context for holding and transitioning to FundsHeld', async () => {
    await service.pay(command);

    const heldTransition = store.transactionContexts.find((call) => call.event === 'funds-held');
    expect(wallets.hold).toHaveBeenCalledWith(
      command.walletId,
      new Decimal('352.50'),
      expect.any(String),
      transactionContext,
    );
    expect(heldTransition?.transaction).toBe(transactionContext);
  });

  it('uses the same transaction context for capture and completing a payment', async () => {
    const payment = await service.pay(command);

    const completedTransition = store.transactionContexts.find((call) => call.event === 'confirmed');
    expect(wallets.capture).toHaveBeenCalledWith(
      payment.walletId,
      payment.reference,
      payment.fee,
      undefined,
      undefined,
      transactionContext,
    );
    expect(completedTransition?.transaction).toBe(transactionContext);
    expect(events.publish).toHaveBeenCalledWith(expect.objectContaining({
      type: 'PaymentCompleted',
      payment,
    }), transactionContext);
  });

  it('returns the original result for a duplicate idempotency key without a second hold', async () => {
    const first = await service.pay(command);
    const second = await service.pay(command);

    expect(second).toEqual(first);
    expect(store.records.size).toBe(1);
    expect(wallets.hold).toHaveBeenCalledTimes(1);
    expect(wallets.capture).toHaveBeenCalledTimes(1);
  });

  it('releases the hold and reports a clear reason after a definitive biller refusal', async () => {
    billers.submitPayment.mockResolvedValue({
      outcome: BillerPaymentOutcome.FAILED,
      reasonCode: 'E102',
      reasonMessage: 'Payment exceeds the bill amount',
    });

    const payment = await service.pay(command);

    expect(payment.state).toBe('Refunded');
    expect(wallets.release).toHaveBeenCalledWith(payment.walletId, payment.reference, {
      paymentState: 'Failed',
      reason: 'Payment exceeds the bill amount',
    }, transactionContext);
    expect(events.publish).toHaveBeenCalledWith(expect.objectContaining({
      type: 'PaymentFailed',
      payment: expect.objectContaining({ reason: 'Payment exceeds the bill amount' }),
    }), transactionContext);
  });

  it('keeps funds held when the biller outcome is unknown', async () => {
    billers.submitPayment.mockResolvedValue({ outcome: BillerPaymentOutcome.UNKNOWN });

    const payment = await service.pay(command);

    expect(payment.state).toBe('Unknown');
    expect(wallets.release).not.toHaveBeenCalled();
    expect(wallets.capture).not.toHaveBeenCalled();
    const timeoutTransition = store.transactionContexts.find(call => call.event === 'timed-out');
    const retrySchedule = timeoutTransition?.retrySchedule;
    expect(retrySchedule &&
      retrySchedule.nextRetryAt.getTime() - retrySchedule.unknownSince.getTime()).toBe(60_000);
  });

  it('ignores a duplicate success callback after completion', async () => {
    const completed = await service.pay(command);
    const duplicate = await service.applyOutcome(completed.reference, {
      outcome: BillerPaymentOutcome.COMPLETED,
    });

    expect(duplicate).toEqual(completed);
    expect(wallets.capture).toHaveBeenCalledTimes(1);
  });
});
