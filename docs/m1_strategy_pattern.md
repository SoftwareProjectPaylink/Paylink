# Strategy pattern for M1 fee calculation

## Problem

The brief defines fixed, percentage-with-minimum and tiered fees. Rates, minimums,
thresholds and promotion dates belong in PostgreSQL configuration. Each calculation
must use Decimal arithmetic and explicit half-up rounding to two decimal places.

## Code before

The actual hard-coded implementation is preserved in commit 6d77fa8. It passed
the seven data-driven fee examples before refactoring. Retrieve it with
git show 6d77fa8:src/modules/fees-commissions/domain/fee-strategy.ts.

~~~typescript
import Decimal from 'decimal.js';

// P7 before version: intentionally hard-coded for the Strategy pattern comparison.
export function calculateFee(billerCode: string, amount: Decimal): Decimal {
  if (billerCode === 'ELECTROCO' || billerCode === 'AQUACO') {
    return new Decimal('2.50');
  } else if (billerCode === 'TOUPNET') {
    return Decimal.max(amount.times('0.015'), '1.00').toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  } else if (billerCode === 'NETCO') {
    return new Decimal(amount.lte('200') ? '2.00' : '4.00');
  }
  throw new Error('Unknown biller');
}
~~~

## Refactoring prompt

Implement the fee calculation of fees-commissions using the Strategy pattern.
Provide FeeStrategy.calculate(amount), fixed, percentage and tiered strategies,
a factory reading fee_rules JSONB parameters, and a promotion decorator.
Use the P2 FeeCalculator port and round half up with decimal.js. Test the
200 EGP boundary, minimum fee, exact promotion start/end, biller isolation,
configuration edits and decimal precision.

## Final implementation

| Component | Path | Responsibility |
|---|---|---|
| FeeStrategy and implementations | src/modules/fees-commissions/domain/fee-strategy.ts | Pure Decimal fee calculation and half-up rounding |
| FeeStrategyFactory | src/modules/fees-commissions/domain/fee-strategy.factory.ts | Build the configured strategy using a builder registry |
| PromotionDecorator | src/modules/fees-commissions/domain/fee-strategy.ts | Waive the fee during an active inclusive promotion interval |
| FeeCalculator | src/modules/fees-commissions/application/fee-calculator.ts | Read the rule, biller promotion and commission rate in one database snapshot |
| FeesModule | src/modules/fees-commissions/fees.module.ts | Export FEE_CALCULATOR_PORT for M2 |
| Data-driven strategy tests | src/modules/fees-commissions/domain/fee-strategy.spec.ts | Fee examples, exact arithmetic, invalid parameters and factory extension |
| PostgreSQL port tests | src/modules/fees-commissions/application/fee-calculator.int-spec.ts | Production wiring, configuration changes and promotion behavior |

The factory reads decimal strings from JSONB. FIXED uses params.amount.
PERCENTAGE uses params.rate and params.min. TIERED uses an ordered params.tiers
array with an inclusive max and fee per tier. A tier's optional min must equal
the preceding max and represents its exclusive lower boundary. An omitted max
makes the final tier unbounded. Gaps, reversed thresholds and empty tiers fail.

The current seed codes are ELECTROCO, AQUACO, TOUPNET and NETCO. TOUPNET is the
existing database spelling. Code matching is exact. ruleApplied is FIXED,
PERCENTAGE, TIERED or PROMOTION_ZERO_FEE. Missing or disabled rules and malformed
parameters raise errors. M2 supplies the calculation time through the P2 at field.

## Critique and trade-offs

The naive function mixed biller selection with hard-coded business values.
Strategies isolate arithmetic, the factory isolates configuration parsing, and
the decorator isolates promotion timing. Adding another rule type requires a
builder registration and a migration to extend the database strategy CHECK.
Existing strategy classes can retain their implementations.

The production calculator performs one query per calculation, making configuration
edits visible on the next call. This adds a database dependency and query cost.
It validates configuration even when an active promotion would waive the fee.

The P2 commissionFor method is synchronous. The calculator initializes its
commission rate from app_settings during module startup and refreshes it on
each successful calculate call. commissionFor uses the most recently loaded
rate. M2 should calculate the fee before deriving its commission. Associating a
commission rate with a saved payment quote would require an explicit port change
if commission settings can change while quotes are in progress.

Pure calculations produce no money movements. Wallet capture owns posting fees,
commissions and the transaction's audit record.

## Verification

The tests cover 100 EGP electricity, 350 EGP water, minimum and proportional
mobile fees, 67 EGP mobile rounding from 1.005 to 1.01, and internet amounts
200 and 200.01. They also check 0.1 plus 0.2 calculated with Decimal, inclusive
promotion start/end, adjacent milliseconds, inactive promotions and promotions
belonging to another biller. PostgreSQL tests verify edited rule parameters and
commission settings apply to the next calculation.

Run npm test -- --runInBand fee-strategy.spec and
npm run test:int -- fee-calculator.int-spec after npm run test:db.

The complete verification run passed 84 unit tests, 66 PostgreSQL integration
tests, build and lint. Integration coverage of the new strategy, factory and
calculator files was 98.87% of lines. RED tests are recorded in 0400c10 and
3000bba, the naive GREEN version in 6d77fa8, and the Strategy refactor in 50f8062.
