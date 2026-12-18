import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../../../common/db/db.tokens';
import { FraudPolicy, FraudPolicyPort } from '../domain/ports/fraud-dependencies.port';

@Injectable()
export class PostgresFraudPolicyAdapter implements FraudPolicyPort {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async getPolicy(): Promise<FraudPolicy> {
    const { rows } = await this.pool.query<{ key: string; value: string }>(`
      SELECT key,value FROM app_settings
      WHERE key IN ('velocity_max_payments','velocity_window_seconds','velocity_block_minutes')`);
    const values = Object.fromEntries(rows.map(row => [row.key, Number(row.value)]));
    return {
      maxPaymentsInWindow: values.velocity_max_payments,
      windowSeconds: values.velocity_window_seconds,
      blockDurationMinutes: values.velocity_block_minutes,
    };
  }
}
