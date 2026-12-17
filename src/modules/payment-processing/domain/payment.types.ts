import Decimal from 'decimal.js';
import { PaymentState } from './payment-state';

export interface PaymentRecord {
  reference: string;
  accountId: string;
  walletId: string;
  agentWalletId?: string;
  idempotencyKey: string;
  billerCode: string;
  serviceId?: string;
  customerReference: string;
  amount: Decimal;
  fee: Decimal;
  total: Decimal;
  state: PaymentState;
  reason?: string;
  createdAt: Date;
}

export interface CreatePayment {
  reference: string;
  accountId: string;
  walletId: string;
  agentWalletId?: string;
  idempotencyKey: string;
  billerCode: string;
  serviceId?: string;
  customerReference: string;
  amount: Decimal;
  fee: Decimal;
  total: Decimal;
}

export interface PaymentDomainEvent {
  type: 'PaymentCompleted' | 'PaymentFailed' | 'PaymentRejected' | 'PaymentPending' | 'PaymentRefunded';
  payment: PaymentRecord;
  occurredAt: Date;
  details?: {
    requestedBy?: string;
    approvedBy?: string;
    reason?: string;
  };
}
