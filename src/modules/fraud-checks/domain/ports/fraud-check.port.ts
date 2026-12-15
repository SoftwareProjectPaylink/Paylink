import Decimal from 'decimal.js';

export const FRAUD_CHECK_PORT = Symbol('FRAUD_CHECK_PORT');

export interface FraudCheckResult {
  passed: boolean;
  reason?: string;
}

export interface FraudCheckPort {
  check(accountId: string, totalAmount: Decimal, at: Date): Promise<FraudCheckResult>;
}
