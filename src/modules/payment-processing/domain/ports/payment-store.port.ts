import { CreatePayment, PaymentRecord } from '../payment.types';
import { PaymentEvent, PaymentState } from '../payment-state';
import type { Queryable } from '../../../../common/db/queryable';

export const PAYMENT_STORE_PORT = Symbol('PAYMENT_STORE_PORT');

export interface PaymentTransitionRecord {
  fromState?: PaymentState;
  toState: PaymentState;
  event: string;
  reason?: string;
  occurredAt: Date;
}

export interface UnknownPaymentRetrySchedule {
  unknownSince: Date;
  nextRetryAt: Date;
}

export interface PaymentStorePort {
  withIdempotencyLock<T>(
    accountId: string,
    key: string,
    operation: () => Promise<T>,
  ): Promise<T>;
  findByIdempotencyKey(accountId: string, key: string): Promise<PaymentRecord | undefined>;
  createOrGet(input: CreatePayment): Promise<{ payment: PaymentRecord; created: boolean }>;
  findByReference(reference: string): Promise<PaymentRecord | undefined>;
  findTransitionsByReference(reference: string): Promise<PaymentTransitionRecord[]>;
  transition(
    reference: string,
    expectedState: PaymentState,
    event: PaymentEvent,
    reason?: string,
    transaction?: Queryable,
    retrySchedule?: UnknownPaymentRetrySchedule,
  ): Promise<PaymentRecord>;
}
