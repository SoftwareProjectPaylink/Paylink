import { PaymentRecord } from '../payment.types';
import { PaymentLedgerRecord, PaymentTransitionRecord } from './payment-store.port';
import Decimal from 'decimal.js';

export const PAYMENT_QUERY_PORT = Symbol('PAYMENT_QUERY_PORT');

export interface PaymentQueryPort {
  findByReference(reference: string): Promise<PaymentRecord | undefined>;
  findHistory(reference: string): Promise<PaymentTransitionRecord[]>;
  findLedgerEntries(reference: string): Promise<PaymentLedgerRecord[]>;
  listUnknownPayments(scope?: { billerCode: string; date: string }): Promise<Array<{ reference: string; amount: Decimal }>>;
}
