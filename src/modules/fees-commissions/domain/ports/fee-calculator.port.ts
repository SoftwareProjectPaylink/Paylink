import Decimal from 'decimal.js';
import type { Queryable } from '../../../../common/db/queryable';

export const FEE_CALCULATOR_PORT = Symbol('FEE_CALCULATOR_PORT');

export interface CalculateFeeParams {
  billerCode: string;
  amount: Decimal;
  at: Date;
}

export interface FeeCalculationResult {
  fee: Decimal;
  ruleApplied: string;
}

export interface FeeCalculatorPort {
  calculate(params: CalculateFeeParams): Promise<FeeCalculationResult>;
  /** Pass the capture client to read settings in the same transaction. */
  commissionFor(fee: Decimal, agentWalletId?: string, client?: Queryable): Promise<Decimal>;
}
