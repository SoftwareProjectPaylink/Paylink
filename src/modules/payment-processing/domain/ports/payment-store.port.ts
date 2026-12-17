import { CreatePayment, PaymentRecord } from '../payment.types';
import { PaymentEvent, PaymentState } from '../payment-state';
import type { Queryable } from '../../../../common/db/queryable';
import Decimal from 'decimal.js';

export const PAYMENT_STORE_PORT = Symbol('PAYMENT_STORE_PORT');

export class DailyPaymentLimitExceeded extends Error {}

export interface PaymentTransitionRecord {
  fromState?: PaymentState;
  toState: PaymentState;
  event: string;
  reason?: string;
  occurredAt: Date;
}

export interface PaymentLedgerRecord {
  walletId: string;
  bucket: 'AVAILABLE' | 'HELD';
  entryType: string;
  amount: Decimal;
  createdAt: Date;
  reason: string;
}

export interface UnknownPaymentSummary {
  reference: string;
  amount: Decimal;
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
  findByReference(reference: string, transaction?: Queryable): Promise<PaymentRecord | undefined>;
  listUnknownPayments(scope?: { billerCode: string; date: string }): Promise<UnknownPaymentSummary[]>;
  findTransitionsByReference(reference: string): Promise<PaymentTransitionRecord[]>;
  findLedgerEntries(reference: string): Promise<PaymentLedgerRecord[]>;
  transition(
    reference: string,
    expectedState: PaymentState,
    event: PaymentEvent,
    reason?: string,
    transaction?: Queryable,
    retrySchedule?: UnknownPaymentRetrySchedule,
  ): Promise<PaymentRecord>;
}
