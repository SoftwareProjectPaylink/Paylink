import Decimal from 'decimal.js';

export interface FeeStrategy {
  calculate(amount: Decimal): Decimal;
}

export function assertAmount(amount: Decimal) {
  if (!amount.isFinite() || amount.isNegative()) throw new Error('Amount must be finite and non-negative');
}

function rounded(value: Decimal) {
  return value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export class FixedFeeStrategy implements FeeStrategy {
  constructor(private readonly fee: Decimal) { assertAmount(fee); }
  calculate(amount: Decimal) {
    assertAmount(amount);
    return rounded(this.fee);
  }
}

export class PercentageFeeStrategy implements FeeStrategy {
  constructor(private readonly rate: Decimal, private readonly minimum: Decimal) {
    assertAmount(rate);
    if (rate.gt('1')) throw new Error('Percentage rate must be between zero and one');
    assertAmount(minimum);
  }
  calculate(amount: Decimal) {
    assertAmount(amount);
    return rounded(Decimal.max(amount.times(this.rate), this.minimum));
  }
}

export interface FeeTier { max?: Decimal; fee: Decimal }

export class TieredFeeStrategy implements FeeStrategy {
  constructor(private readonly tiers: readonly FeeTier[]) {
    if (!tiers.length) throw new Error('Fee tiers are empty');
    let previous = new Decimal('0');
    for (const [index, tier] of tiers.entries()) {
      assertAmount(tier.fee);
      if (tier.max !== undefined) {
        if (!tier.max.isFinite() || tier.max.lte(previous)) throw new Error('Fee tiers must increase');
        previous = tier.max;
      } else if (index !== tiers.length - 1) throw new Error('Unbounded tier must be last');
    }
  }
  calculate(amount: Decimal) {
    assertAmount(amount);
    const tier = this.tiers.find(item => item.max === undefined || amount.lte(item.max));
    if (!tier) throw new Error('Amount outside configured fee tiers');
    return rounded(tier.fee);
  }
}

export interface FeePromotion { startsAt: Date; endsAt: Date; active: boolean }

export class PromotionDecorator implements FeeStrategy {
  readonly applies: boolean;
  constructor(private readonly inner: FeeStrategy, promotion: FeePromotion | undefined, at: Date) {
    if (!Number.isFinite(at.getTime())) throw new Error('Invalid fee calculation date');
    this.applies = !!promotion?.active && at >= promotion.startsAt && at <= promotion.endsAt;
  }
  calculate(amount: Decimal) {
    assertAmount(amount);
    return this.applies ? new Decimal('0') : this.inner.calculate(amount);
  }
}
