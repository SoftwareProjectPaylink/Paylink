import { Injectable, Module } from '@nestjs/common';
import Decimal from 'decimal.js';
import { Queryable } from '../../../common/db/queryable';

@Injectable()
export class DailyLimits {
  async get(db: Queryable, level: 'basic' | 'verified'): Promise<Decimal> {
    const { rows } = await db.query('SELECT value FROM app_settings WHERE key=$1', ['daily_limit_' + level]);
    const value = (rows[0] as { value: string } | undefined)?.value;
    if (!value || !/^\d+(\.\d{1,2})?$/.test(value)) {
      throw new Error('Missing or invalid daily limit for ' + level);
    }
    return new Decimal(value);
  }
}

@Module({ providers: [DailyLimits], exports: [DailyLimits] })
export class DailyLimitsModule {}
