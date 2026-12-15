import Decimal from 'decimal.js';
import { assertAmount } from '../../domain/fee-strategy';
import {
  FeeCalculatorPort,
  CalculateFeeParams,
  FeeCalculationResult,
} from '../../domain/ports/fee-calculator.port';

interface PromotionConfig {
  billerCode: string;
  startDate: Date;
  endDate: Date;
}

export class FakeFeeCalculatorAdapter implements FeeCalculatorPort {
  private promotion: PromotionConfig | null = null;

  public setPromotion(billerCode: string, startDate: Date, endDate: Date): void {
    this.promotion = {
      billerCode,
      startDate,
      endDate,
    };
  }

  public clearPromotion(): void {
    this.promotion = null;
  }

  public async calculate(params: CalculateFeeParams): Promise<FeeCalculationResult> {
    const { billerCode, amount, at } = params;

    // Promotion check: 0 fee for designated biller during promo window
    if (
      this.promotion &&
      this.promotion.billerCode === billerCode &&
      at >= this.promotion.startDate &&
      at <= this.promotion.endDate
    ) {
      return {
        fee: new Decimal('0.00'),
        ruleApplied: 'PROMOTION_ZERO_FEE',
      };
    }

    const code = billerCode.toUpperCase();

    // Electricity and Water: fixed 2.50 EGP
    if (code.includes('ELECTRICITY') || code.includes('WATER')) {
      return {
        fee: new Decimal('2.50'),
        ruleApplied: 'FIXED_UTILITY_FEE',
      };
    }

    // Mobile top-up: 1.5% of amount, minimum 1.00 EGP
    if (code.includes('MOBILE')) {
      const percentageFee = amount.times(new Decimal('0.015'));
      const minFee = new Decimal('1.00');
      const calculatedFee = percentageFee.lessThan(minFee) ? minFee : percentageFee;
      return {
        fee: calculatedFee.toDecimalPlaces(2, Decimal.ROUND_HALF_UP),
        ruleApplied: 'MOBILE_PERCENTAGE_WITH_MINIMUM',
      };
    }

    // Internet: tiered (2.00 EGP <= 200, 4.00 EGP > 200)
    if (code.includes('INTERNET')) {
      const threshold = new Decimal('200.00');
      const fee = amount.lessThanOrEqualTo(threshold)
        ? new Decimal('2.00')
        : new Decimal('4.00');
      return {
        fee,
        ruleApplied: 'INTERNET_TIERED_FEE',
      };
    }

    // Default fallback fee for unconfigured billers
    return {
      fee: new Decimal('2.50'),
      ruleApplied: 'DEFAULT_FALLBACK_FEE',
    };
  }

  public async commissionFor(fee: Decimal, agentWalletId?: string): Promise<Decimal> {
    assertAmount(fee);
    if (!agentWalletId) return new Decimal('0');
    // Agent commission = 40% of the service fee
    return fee.times(new Decimal('0.40')).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  }
}
