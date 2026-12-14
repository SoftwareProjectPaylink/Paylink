import Decimal from 'decimal.js';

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
  commissionFor(fee: Decimal): Decimal;
}
