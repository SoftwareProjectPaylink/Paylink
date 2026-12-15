import { Logger } from '@nestjs/common';
import Decimal from 'decimal.js';
import { BillerPaymentOutcome } from '../../../biller-integration/models/biller.models';
import { BillerGatewayPort } from '../../../biller-integration/ports/biller-gateway.port';
import { PaymentProcessing } from './payment-processing';
import {
  UnknownPaymentRetryClaim,
  UnknownPaymentRetryQueuePort,
  UnknownPaymentRetryPolicy,
} from '../domain/ports/unknown-payment-retry.port';
import { UnknownPaymentRetryWorker } from './unknown-payment-retry.worker';

describe('UnknownPaymentRetryWorker', () => {
  const at = new Date('2026-12-15T12:01:00.000Z');
  const unknownSince = new Date('2026-12-15T12:00:00.000Z');
  const leaseUntil = new Date('2026-12-15T12:01:30.000Z');
  const payment = {
    reference: 'payment-1',
    accountId: 'customer-1',
    walletId: 'wallet-1',
    idempotencyKey: 'key-1',
    billerCode: 'ELECTROCO',
    customerReference: 'meter-1',
    amount: new Decimal('50.00'),
    fee: new Decimal('2.50'),
    total: new Decimal('52.50'),
    state: 'Unknown' as const,
    createdAt: unknownSince,
  };
  const claim: UnknownPaymentRetryClaim = {
    payment,
    unknownSince,
    retryCount: 0,
    leaseUntil,
  };
  const policy: UnknownPaymentRetryPolicy = {
    retryAfterMinutes: [1, 5, 15],
    pollIntervalMs: 5_000,
    leaseSeconds: 30,
    batchSize: 10,
  };
  let queue: jest.Mocked<UnknownPaymentRetryQueuePort>;
  let billers: jest.Mocked<Pick<BillerGatewayPort, 'checkStatus'>>;
  let processing: jest.Mocked<Pick<PaymentProcessing, 'applyOutcome'>>;
  let worker: UnknownPaymentRetryWorker;
  let logError: jest.SpyInstance | undefined;

  beforeEach(() => {
    logError = undefined;
    queue = {
      claimDue: jest.fn().mockResolvedValue([claim]),
      recordUnresolved: jest.fn().mockResolvedValue(true),
    };
    billers = {
      checkStatus: jest.fn(),
    };
    processing = {
      applyOutcome: jest.fn().mockResolvedValue({ ...payment, state: 'Completed' }),
    };
    worker = new UnknownPaymentRetryWorker(queue, processing, billers, policy);
  });

  afterEach(() => {
    logError?.mockRestore();
  });

  it('checks status and delegates a definite biller outcome to payment processing', async () => {
    billers.checkStatus.mockResolvedValue({ outcome: BillerPaymentOutcome.COMPLETED });

    await worker.runOnce(at);

    expect(billers.checkStatus).toHaveBeenCalledWith({
      billerCode: payment.billerCode,
      paymentReference: payment.reference,
    });
    expect(processing.applyOutcome).toHaveBeenCalledWith(payment.reference, {
      outcome: BillerPaymentOutcome.COMPLETED,
    });
    expect(queue.recordUnresolved).not.toHaveBeenCalled();
  });

  it('keeps an unresolved payment held and schedules the next check at minute five', async () => {
    billers.checkStatus.mockResolvedValue({ outcome: BillerPaymentOutcome.UNKNOWN });

    await worker.runOnce(at);

    expect(processing.applyOutcome).not.toHaveBeenCalled();
    expect(queue.recordUnresolved).toHaveBeenCalledWith(
      payment.reference,
      0,
      leaseUntil,
      new Date('2026-12-15T12:05:00.000Z'),
    );
  });

  it('schedules the third check at minute fifteen from when the payment became Unknown', async () => {
    queue.claimDue.mockResolvedValueOnce([{
      ...claim,
      retryCount: 1,
    }]);
    billers.checkStatus.mockResolvedValue({ outcome: BillerPaymentOutcome.UNKNOWN });

    await worker.runOnce(new Date('2026-12-15T12:05:00.000Z'));

    expect(queue.recordUnresolved).toHaveBeenCalledWith(
      payment.reference,
      1,
      leaseUntil,
      new Date('2026-12-15T12:15:00.000Z'),
    );
  });

  it('stops scheduling after the third unanswered status check', async () => {
    queue.claimDue.mockResolvedValueOnce([{
      ...claim,
      retryCount: 2,
    }]);
    billers.checkStatus.mockResolvedValue({ outcome: BillerPaymentOutcome.PENDING });

    await worker.runOnce(new Date('2026-12-15T12:15:00.000Z'));

    expect(queue.recordUnresolved).toHaveBeenCalledWith(
      payment.reference,
      2,
      leaseUntil,
      null,
    );
  });

  it('treats a status-check error as unresolved and schedules a retry', async () => {
    billers.checkStatus.mockRejectedValue(new Error('Biller status endpoint unavailable'));
    logError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    await worker.runOnce(at);

    expect(queue.recordUnresolved).toHaveBeenCalledWith(
      payment.reference,
      0,
      leaseUntil,
      new Date('2026-12-15T12:05:00.000Z'),
    );
    expect(logError).toHaveBeenCalledWith(
      expect.stringContaining('Status check failed for payment-1'),
      expect.any(String),
    );
  });
});
