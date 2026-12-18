import { PaymentRecord } from '../payment.types';

export const UNKNOWN_PAYMENT_RETRY_QUEUE = Symbol('UNKNOWN_PAYMENT_RETRY_QUEUE');
export const UNKNOWN_PAYMENT_RETRY_POLICY = Symbol('UNKNOWN_PAYMENT_RETRY_POLICY');

export interface UnknownPaymentRetryClaim {
  payment: PaymentRecord;
  unknownSince: Date;
  retryCount: number;
  leaseUntil: Date;
}

export interface UnknownPaymentRetryQueuePort {
  listInterrupted?(limit: number): Promise<PaymentRecord[]>;
  claimDue(at: Date, leaseUntil: Date, limit: number): Promise<UnknownPaymentRetryClaim[]>;
  recordUnresolved(
    reference: string,
    expectedRetryCount: number,
    leaseUntil: Date,
    nextRetryAt: Date | null,
  ): Promise<boolean>;
}

export interface UnknownPaymentRetryPolicy {
  retryAfterMinutes: number[];
  pollIntervalMs: number;
  leaseSeconds: number;
  batchSize: number;
}
