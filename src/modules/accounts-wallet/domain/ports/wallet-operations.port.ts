import Decimal from 'decimal.js';
import type { Queryable } from '../../../../common/db/queryable';
export * from './wallet-errors';

export const WALLET_OPERATIONS_PORT = Symbol('WALLET_OPERATIONS_PORT');

export interface WalletBalance {
  availableBalance: Decimal;
  heldBalance: Decimal;
}

export interface HoldResult {
  success: boolean;
  paymentRef: string;
  walletId: string;
  amount: Decimal;
  heldAt: Date;
}

export interface ReleaseResult {
  success: boolean;
  paymentRef: string;
  walletId: string;
  releasedAt: Date;
}

export interface CaptureResult {
  success: boolean;
  paymentRef: string;
  walletId: string;
  capturedAmount: Decimal;
  feeAmount: Decimal;
  agentWalletId?: string;
  commissionAmount?: Decimal;
  capturedAt: Date;
}

export interface CreditResult {
  success: boolean;
  walletId: string;
  amount: Decimal;
  reason: string;
  ref: string;
  creditedAt: Date;
}

export interface RefundResult {
  success: boolean;
  paymentRef: string;
  refundedAmount: Decimal;
  refundedAt: Date;
}

/** M2 supplies this only after the biller definitively refused the payment. */
export interface FailedPaymentDecision {
  paymentState: 'Failed';
  reason: string;
}

/** Completed refunds require a support approval checked against M1 accounts. */
export type RefundDecision = FailedPaymentDecision | {
  paymentState: 'Completed';
  approvedBy: string;
  reason: string;
};

export interface WalletOperationsPort {
  getBalance(walletId: string): Promise<WalletBalance>;
  hold(walletId: string, amount: Decimal, paymentRef: string, transaction?: Queryable): Promise<HoldResult>;
  release(
    walletId: string,
    paymentRef: string,
    decision?: FailedPaymentDecision,
    transaction?: Queryable,
  ): Promise<ReleaseResult>;
  capture(
    walletId: string,
    paymentRef: string,
    feeAmount: Decimal,
    agentWalletId?: string,
    commissionAmount?: Decimal,
    transaction?: Queryable,
  ): Promise<CaptureResult>;
  credit(
    walletId: string,
    amount: Decimal,
    reason: string,
    ref: string,
    transaction?: Queryable,
  ): Promise<CreditResult>;
  refund(paymentRef: string, decision?: RefundDecision, transaction?: Queryable): Promise<RefundResult>;
}
