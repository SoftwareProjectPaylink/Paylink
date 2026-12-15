import Decimal from 'decimal.js';

export const PAYMENT_HISTORY_PORT = Symbol('PAYMENT_HISTORY_PORT');
export const ACCOUNT_BLOCK_PORT = Symbol('ACCOUNT_BLOCK_PORT');
export const FRAUD_POLICY_PORT = Symbol('FRAUD_POLICY_PORT');

export interface PaymentHistoryPort {
  /** Total of prior payments that are completed or still hold funds during the current day. */
  dailyTotal(accountId: string, at: Date): Promise<Decimal>;
  /** Attempts in the window, including the current newly-created payment intent. */
  recentAttemptCount(accountId: string, at: Date, windowSeconds: number): Promise<number>;
}

export interface AccountBlockPort {
  isBlocked(accountId: string, at: Date): Promise<boolean>;
  block(accountId: string, reason: string, blockedUntil: Date): Promise<void>;
}

export interface FraudPolicy {
  maxPaymentsInWindow: number;
  windowSeconds: number;
  blockDurationMinutes: number;
}

export interface FraudPolicyPort {
  getPolicy(): Promise<FraudPolicy>;
}
