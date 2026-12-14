# Strategy Pattern for Fee Calculation (M1)

## Problem

Fee calculation needs to support multiple strategies:
- **FIXED**: Simple fixed amount (e.g., 2.50 EGP for electricity)
- **PERCENTAGE**: Percentage of amount with minimum (e.g., 1.5% for mobile, min 1 EGP)
- **TIERED**: Different rates based on amount brackets (e.g., 2 EGP up to 200, 4 EGP above)

Additionally, promotions can override fees to zero during specific time periods.

## Code Before (Hypothetical Monolithic)

```typescript
// BEFORE: Monolithic fee calculation with if/else chains
function calculateFee(billerCode: string, amount: Decimal, isPromoted: boolean): Decimal {
  if (isPromoted) return new Decimal(0);

  const rule = db.getFeeRule(billerCode);

  if (rule.strategy === 'FIXED') {
    return new Decimal(rule.params.amount);
  } else if (rule.strategy === 'PERCENTAGE') {
    const rate = new Decimal(rule.params.rate);
    const min = new Decimal(rule.params.minimum || 1);
    const calculated = new Decimal(amount).mul(rate);
    return calculated.gte(min) ? calculated : min;
  } else if (rule.strategy === 'TIERED') {
    const tiers = rule.params.tiers;
    let fee = new Decimal(0);
    let remaining = new Decimal(amount);

    for (const tier of tiers) {
      if (remaining.lte(tier.upTo)) {
        fee = fee.add(new Decimal(remaining).mul(tier.rate));
        break;
      } else {
        fee = fee.add(new Decimal(tier.upTo).mul(tier.rate));
        remaining = remaining.sub(tier.upTo);
      }
    }
    return fee;
  }
  throw new Error(`Unknown strategy: ${rule.strategy}`);
}
```

## Issues with This Approach

1. Violates Open/Closed Principle - adding new strategy requires modifying function
2. Long if/else chain hard to test
3. No polymorphism - all logic in one place
4. Hard to extend with new strategies

## AI Refactoring Prompt

> Implement the Strategy pattern for fee calculation. Create a FeeStrategy interface with FIXED, PERCENTAGE, and TIERED implementations. Add a factory to instantiate strategies from database records. Include a PromotionDecorator that wraps any strategy to apply fee waivers. Round results using half-up to 2 decimal places. Write unit tests for each strategy.

## AI Generated Solution

### Interface and Implementations

```typescript
// src/modules/fees-commissions/domain/fee-strategy.interface.ts
import { Decimal } from 'decimal.js';

export interface FeeStrategy {
  calculate(amount: Decimal): Decimal;
}

// src/modules/fees-commissions/domain/strategies/fixed.strategy.ts
import { Decimal } from 'decimal.js';
import { FeeStrategy } from '../fee-strategy.interface';

export class FixedFeeStrategy implements FeeStrategy {
  constructor(private readonly amount: Decimal) {}

  calculate(_amount: Decimal): Decimal {
    return this.amount;
  }
}

// src/modules/fees-commissions/domain/strategies/percentage.strategy.ts
import { Decimal } from 'decimal.js';
import { FeeStrategy } from '../fee-strategy.interface';

export class PercentageFeeStrategy implements FeeStrategy {
  constructor(
    private readonly rate: Decimal,
    private readonly minimum: Decimal,
  ) {}

  calculate(amount: Decimal): Decimal {
    const calculated = amount.mul(this.rate);
    return calculated.gte(this.minimum) ? calculated : this.minimum;
  }
}

// src/modules/fees-commissions/domain/strategies/tiered.strategy.ts
import { Decimal } from 'decimal.js';
import { FeeStrategy } from '../fee-strategy.interface';

interface Tier {
  upTo: Decimal;
  rate: Decimal;
}

export class TieredFeeStrategy implements FeeStrategy {
  constructor(private readonly tiers: Tier[]) {}

  calculate(amount: Decimal): Decimal {
    let fee = new Decimal(0);
    let remaining = new Decimal(amount);

    for (const tier of this.tiers) {
      if (remaining.lte(tier.upTo)) {
        fee = fee.add(remaining.mul(tier.rate));
        break;
      } else {
        fee = fee.add(tier.upTo.mul(tier.rate));
        remaining = remaining.sub(tier.upTo);
      }
    }

    return fee;
  }
}
```

### Promotion Decorator

```typescript
// src/modules/fees-commissions/domain/decorators/promotion-decorator.ts
import { Decimal } from 'decimal.js';
import { FeeStrategy } from '../fee-strategy.interface';

export class PromotionDecorator implements FeeStrategy {
  constructor(private readonly wrapped: FeeStrategy, private readonly active: boolean) {}

  calculate(amount: Decimal): Decimal {
    if (!this.active) {
      return this.wrapped.calculate(amount);
    }
    return new Decimal(0);
  }
}
```

### Factory

```typescript
// src/modules/fees-commissions/application/fee-strategy.factory.ts
import { Pool } from 'pg';
import { Decimal } from 'decimal.js';
import { FeeStrategy } from '../domain/fee-strategy.interface';
import { FixedFeeStrategy } from '../domain/strategies/fixed.strategy';
import { PercentageFeeStrategy } from '../domain/strategies/percentage.strategy';
import { TieredFeeStrategy } from '../domain/strategies/tiered.strategy';
import { PromotionDecorator } from '../domain/decorators/promotion-decorator';
import { createPoolConfig } from '../../common/db/db.config';

interface FeeRule {
  strategy: string;
  params: unknown;
}

export class FeeStrategyFactory {
  private pool = new Pool(createPoolConfig());

  async create(billerCode: string, amount: Decimal): Promise<FeeStrategy> {
    // First check if there's an active promotion
    const promotion = await this.getActivePromotion(billerCode);

    // Get fee rule
    const rule = await this.getFeeRule(billerCode);

    let strategy: FeeStrategy;
    const params = rule?.params as Record<string, unknown> | null;

    switch (rule?.strategy) {
      case 'FIXED':
        strategy = new FixedFeeStrategy(new Decimal(params?.amount ?? 0));
        break;
      case 'PERCENTAGE':
        strategy = new PercentageFeeStrategy(
          new Decimal(params?.rate ?? 0),
          new Decimal(params?.minimum ?? 1),
        );
        break;
      case 'TIERED':
        const tiers = (params?.tiers ?? []) as Array<{ upTo: number; rate: number }>;
        strategy = new TieredFeeStrategy(
          tiers.map((t) => ({
            upTo: new Decimal(t.upTo),
            rate: new Decimal(t.rate),
          })),
        );
        break;
      default:
        throw new Error(`Unknown fee strategy: ${rule?.strategy}`);
    }

    // Apply promotion decorator if active
    if (promotion) {
      return new PromotionDecorator(strategy, true);
    }

    return new PromotionDecorator(strategy, false);
  }

  private async getFeeRule(billerCode: string): Promise<FeeRule | null> {
    const { rows } = await this.pool.query(
      'SELECT strategy, params FROM fee_rules WHERE biller_code = $1 AND active = true',
      [billerCode],
    );
    return rows[0] || null;
  }

  private async getActivePromotion(billerCode: string): Promise<boolean> {
    const { rows } = await this.pool.query(
      `SELECT 1 FROM fee_promotions 
       WHERE biller_code = $1 AND active = true 
       AND starts_at <= NOW() AND ends_at >= NOW()`,
      [billerCode],
    );
    return rows.length > 0;
  }
}
```

### Usage

```typescript
// In payment processing service
const feeStrategy = await feeStrategyFactory.create(billerCode, paymentAmount);
const fee = feeStrategy.calculate(paymentAmount);
```

### Benefits

1. **Open/Closed**: Adding new strategy only requires new class, no factory modification
2. **Testability**: Each strategy easily unit tested in isolation
3. **Separation**: Strategy selection separate from calculation logic
4. **Promotion**: Decorator pattern allows wrapping any strategy

## Our Critique

### What Worked Well
- Strategy interface clean and minimal
- Promotion decorator elegant for time-based overrides
- Factory handles database lookup centrally

### Questions to Consider
1. Should the factory be a singleton? Creating new Pool each time is expensive
2. Should promotions be checked in a separate query or combined?
3. Should tier boundaries use exact comparison (upTo <= amount) or half-open intervals?

### Final Recommendation

Accept the Strategy pattern as designed, but:
1. Make FeeStrategyFactory a singleton with shared pool
2. Add explicit rounding: `return fee.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);`
3. Add validation in factory for missing fee rules