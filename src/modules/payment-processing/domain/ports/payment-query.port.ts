import { PaymentRecord } from '../payment.types';
import { PaymentTransitionRecord } from './payment-store.port';
import Decimal from 'decimal.js';

export const PAYMENT_QUERY_PORT = Symbol('PAYMENT_QUERY_PORT');

export interface PaymentQueryPort {
  findByReference(reference: string): Promise<PaymentRecord | undefined>;
  findHistory(reference: string): Promise<PaymentTransitionRecord[]>;
  listUnknownPayments(): Promise<Array<{ reference: string; amount: Decimal }>>;
}
