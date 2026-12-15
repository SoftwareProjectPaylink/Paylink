import { Inject, Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import type { Pool } from 'pg';
import { PG_POOL } from '../../../common/db/db.tokens';
import { Queryable } from '../../../common/db/queryable';
import { CalculateFeeParams, FeeCalculatorPort } from '../domain/ports/fee-calculator.port';
import { assertAmount, PromotionDecorator } from '../domain/fee-strategy';
import { configuredDecimal, FeeStrategyFactory } from '../domain/fee-strategy.factory';

type FeeConfiguration = {
  strategy: string; params: unknown; commission_rate: string | null;
  starts_at: Date | null; ends_at: Date | null; promotion_active: boolean | null;
};

@Injectable()
export class FeeCalculator implements FeeCalculatorPort {
  constructor(@Inject(PG_POOL) private readonly db: Pool, private readonly factory: FeeStrategyFactory) {}

  private rate(value: unknown) {
    const rate = configuredDecimal(value);
    if (rate.gt('1')) throw new Error('Commission rate must be between zero and one');
    return rate;
  }

  async calculate({ billerCode, amount, at }: CalculateFeeParams) {
    assertAmount(amount);
    if (!Number.isFinite(at.getTime())) throw new Error('Invalid fee calculation date');
    // One statement gives the rule, promotion and commission rate one snapshot.
    const { rows } = await this.db.query<FeeConfiguration>(`SELECT r.strategy,r.params,
      p.starts_at,p.ends_at,p.active AS promotion_active,
      (SELECT value FROM app_settings WHERE key='commission_rate') AS commission_rate
      FROM fee_rules r LEFT JOIN fee_promotions p ON p.biller_code=r.biller_code
      WHERE r.biller_code=$1 AND r.active`, [billerCode]);
    const row = rows[0];
    if (!row) throw new Error('No active fee rule for ' + billerCode);
    const strategy = this.factory.create(row);
    const promotion = row.starts_at && row.ends_at ? {
      startsAt: row.starts_at, endsAt: row.ends_at, active: row.promotion_active === true,
    } : undefined;
    const decorated = new PromotionDecorator(strategy, promotion, at);
    const fee = decorated.calculate(amount);
    this.rate(row.commission_rate);
    return { fee, ruleApplied: decorated.applies ? 'PROMOTION_ZERO_FEE' : row.strategy };
  }

  async commissionFor(fee: Decimal, agentWalletId?: string, client: Queryable = this.db): Promise<Decimal> {
    assertAmount(fee);
    if (!agentWalletId) return new Decimal('0');
    const { rows } = await client.query("SELECT value FROM app_settings WHERE key='commission_rate'");
    const rate = this.rate((rows[0] as { value: string } | undefined)?.value);
    return fee.times(rate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  }
}
