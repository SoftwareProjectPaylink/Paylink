import { PaymentRecord } from '../payment.types';
import { PaymentTransitionRecord } from './payment-store.port';

export const PAYMENT_QUERY_PORT = Symbol('PAYMENT_QUERY_PORT');

export interface PaymentQueryPort {
  findByReference(reference: string): Promise<PaymentRecord | undefined>;
  findHistory(reference: string): Promise<PaymentTransitionRecord[]>;
}
