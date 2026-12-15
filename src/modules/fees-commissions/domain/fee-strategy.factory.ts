import Decimal from 'decimal.js';
import { FeeStrategy, FixedFeeStrategy, PercentageFeeStrategy, TieredFeeStrategy } from './fee-strategy';

export function parameters(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid fee parameters');
  return value as Record<string, unknown>;
}

// JSONB money is stored as text so pg never converts it to a JavaScript float.
export function configuredDecimal(value: unknown): Decimal {
  if (typeof value !== 'string' || !/^\d+(\.\d+)?$/.test(value)) {
    throw new Error('Fee configuration requires non-negative decimal strings');
  }
  const decimal = new Decimal(value);
  if (!decimal.isFinite()) throw new Error('Invalid fee configuration');
  return decimal;
}

type Builder = (params: Record<string, unknown>) => FeeStrategy;
const builders: Record<string, Builder> = {
  FIXED: params => new FixedFeeStrategy(configuredDecimal(params.amount)),
  PERCENTAGE: params => new PercentageFeeStrategy(configuredDecimal(params.rate), configuredDecimal(params.min)),
  TIERED: params => {
    if (!Array.isArray(params.tiers)) throw new Error('Fee tiers must be an array');
    let lower = new Decimal('0');
    const tiers = params.tiers.map((value: unknown) => {
      const tier = parameters(value);
      if (tier.min !== undefined && !configuredDecimal(tier.min).eq(lower)) {
        throw new Error('Fee tiers must be contiguous');
      }
      const max = tier.max === undefined ? undefined : configuredDecimal(tier.max);
      if (max !== undefined) lower = max;
      return { max, fee: configuredDecimal(tier.fee) };
    });
    return new TieredFeeStrategy(tiers);
  },
};

export class FeeStrategyFactory {
  constructor(private readonly registry: Readonly<Record<string, Builder>> = builders) {}
  create(row: { strategy: string; params: unknown }): FeeStrategy {
    if (!Object.hasOwn(this.registry, row.strategy)) throw new Error('Unsupported fee strategy: ' + row.strategy);
    return this.registry[row.strategy](parameters(row.params));
  }
}
